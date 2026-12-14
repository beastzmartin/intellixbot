# INTELLIX.BOT — PROJECT PHOENIX: COMPLETE ENTERPRISE FORENSIC AUDIT (ALL-IN-ONE MASTER REPORT)

> **Explicit Release Recommendation:** **`NO-GO`**  
> **Git Baseline:** Branch `fix/bugs-and-misc-improvements` | Commit `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Audit Mode:** Strict Read-Only Forensic Audit (`27` Reports Unified Verbatim + Machine Registries [`findings-registry.json`](./findings-registry.json) / [`findings-registry.csv`](./findings-registry.csv))  
> **Canonical Finding Count:** **`39`** Deduplicated Findings (**`10` P0 Critical**, **`21` P1 High**, **`8` P2 Medium**)

---

## Master Table of Contents

01. [01 — Executive Summary and Production Readiness](#01-executive-summary-and-production-readiness) *(source: `01_EXECUTIVE_SUMMARY_AND_PRODUCTION_READINESS.md`)*
02. [02 — Repository Architecture and Module Inventory](#02-repository-architecture-and-module-inventory) *(source: `02_REPOSITORY_ARCHITECTURE_AND_MODULE_INVENTORY.md`)*
03. [03 — Previous Audit Regression Verification](#03-previous-audit-regression-verification) *(source: `03_PREVIOUS_AUDIT_REGRESSION_VERIFICATION.md`)*
04. [04 — Multi-Tenant Security and IDOR Audit](#04-multi-tenant-security-and-idor-audit) *(source: `04_MULTI_TENANT_SECURITY_AND_IDOR_AUDIT.md`)*
05. [05 — Authentication, RBAC and Permission Matrix](#05-authentication-rbac-and-permission-matrix) *(source: `05_AUTHENTICATION_RBAC_AND_PERMISSION_MATRIX.md`)*
06. [06 — Tasks, Projects, Checklists and Approvals](#06-tasks-projects-checklists-and-approvals) *(source: `06_TASKS_PROJECTS_CHECKLISTS_AND_APPROVALS.md`)*
07. [07 — Attendance and Time Tracking](#07-attendance-and-time-tracking) *(source: `07_ATTENDANCE_AND_TIME_TRACKING.md`)*
08. [08 — HRMS, Payroll and Employee Self-Service](#08-hrms-payroll-and-employee-self-service) *(source: `08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md`)*
09. [09 — Location Intelligence and Field Workforce](#09-location-intelligence-and-field-workforce) *(source: `09_LOCATION_INTELLIGENCE_AND_FIELD_WORKFORCE.md`)*
10. [10 — AI Assistant and Voice Processing](#10-ai-assistant-and-voice-processing) *(source: `10_AI_ASSISTANT_AND_VOICE_PROCESSING.md`)*
11. [11 — WhatsApp Integration](#11-whatsapp-integration) *(source: `11_WHATSAPP_INTEGRATION.md`)*
12. [12 — Automation Studio and Integration Hub](#12-automation-studio-and-integration-hub) *(source: `12_AUTOMATION_STUDIO_AND_INTEGRATION_HUB.md`)*
13. [13 — Departments, Workload and Remaining Modules](#13-departments-workload-and-remaining-modules) *(source: `13_DEPARTMENTS_WORKLOAD_AND_REMAINING_MODULES.md`)*
14. [14 — Billing, Subscription and Financial Integrity](#14-billing-subscription-and-financial-integrity) *(source: `14_BILLING_SUBSCRIPTION_AND_FINANCIAL_INTEGRITY.md`)*
15. [15 — Database, Performance and Scalability](#15-database-performance-and-scalability) *(source: `15_DATABASE_PERFORMANCE_AND_SCALABILITY.md`)*
16. [16 — Web Frontend Functional Audit](#16-web-frontend-functional-audit) *(source: `16_WEB_FRONTEND_FUNCTIONAL_AUDIT.md`)*
17. [17 — Mobile Application and Native Readiness](#17-mobile-application-and-native-readiness) *(source: `17_MOBILE_APPLICATION_AND_NATIVE_READINESS.md`)*
18. [18 — Cross-Platform Feature Parity Matrix](#18-cross-platform-feature-parity-matrix) *(source: `18_CROSS_PLATFORM_FEATURE_PARITY_MATRIX.md`)*
19. [19 — UI/UX and Product Simplicity Audit](#19-uiux-and-product-simplicity-audit) *(source: `19_UI_UX_AND_PRODUCT_SIMPLICITY_AUDIT.md`)*
20. [20 — End-to-End User Journeys and Edge Cases](#20-end-to-end-user-journeys-and-edge-cases) *(source: `20_END_TO_END_USER_JOURNEYS_AND_EDGE_CASES.md`)*
21. [21 — Infrastructure, Deployment and Reliability](#21-infrastructure-deployment-and-reliability) *(source: `21_INFRASTRUCTURE_DEPLOYMENT_AND_RELIABILITY.md`)*
22. [22 — Test Coverage and Regression Test Plan](#22-test-coverage-and-regression-test-plan) *(source: `22_TEST_COVERAGE_AND_REGRESSION_TEST_PLAN.md`)*
23. [23 — Consolidated Findings Registry](#23-consolidated-findings-registry) *(source: `23_CONSOLIDATED_FINDINGS_REGISTRY.md`)*
24. [24 — Prioritized Remediation Roadmap](#24-prioritized-remediation-roadmap) *(source: `24_PRIORITIZED_REMEDIATION_ROADMAP.md`)*
25. [25 — AI Coding Agent Remediation Prompt Pack](#25-ai-coding-agent-remediation-prompt-pack) *(source: `25_AI_CODING_AGENT_REMEDIATION_PROMPT_PACK.md`)*
26. [26 — Open Founder and Product Decisions](#26-open-founder-and-product-decisions) *(source: `26_OPEN_FOUNDER_AND_PRODUCT_DECISIONS.md`)*
27. [27 — Final Audit Coverage and Verification Manifest](#27-final-audit-coverage-and-verification-manifest) *(source: `27_FINAL_AUDIT_COVERAGE_AND_VERIFICATION_MANIFEST.md`)*

---

# 01 — Executive Summary and Production Readiness

> **Audit Designation**: Intellix.Bot — Project Phoenix Independent Forensic Audit  
> **Git Baseline**: Branch `fix/bugs-and-misc-improvements` | Commit `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Audit Mode**: Strict Read-Only Forensic Source, Architecture, Database, Infrastructure, Web & Mobile Verification  
> **Deliverables Index**: Reports [`01`–`27`](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/27_FINAL_AUDIT_COVERAGE_AND_VERIFICATION_MANIFEST.md) + Machine-Readable [`findings-registry.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.json) / [`findings-registry.csv`](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.csv)

---

## EXPLICIT RELEASE RECOMMENDATION: **NO-GO**

Intellix.Bot is **NOT safe for real enterprise customers, public self-serve launch, or App Store / Google Play mobile release** on the audited commit (`d7f9897adf46f8234ee7dd242a7914c9626ca4ef`).  

Project Phoenix identified **`39` canonical findings (`10` P0 Critical, `21` P1 High, `8` P2 Medium)** across security, RBAC, approvals, payroll, database integrity, web builds, mobile native bridges, and DevOps reliability. Although individual defensive modules have improved markedly since earlier internal audits (notably wallet locking, payroll Decimal arithmetic, per-employee attendance locking, permission key/OpenAPI drift tooling, and large passing unit test suites), **ten P0 failures can directly cause cross-tenant writes, confidential project exposure, rate-limit collapse, payroll crashes/fraud, and approval bypasses**.

---

## 1. Domain Readiness Scorecard & Methodology

### Scoring Methodology (Deterministic, Evidence-Weighted)
Scores (`0`–`100`) reflect **verified production readiness**, NOT code volume:
- Start at `100`
- `-25` per unresolved **P0** blocker in the domain (`-15` if indirect dependency from core infra)
- `-10` per unresolved **P1** defect
- `-4` per **P2** defect
- Additional cap at `<= 55` ("Insufficient / Unverified" ceiling) whenever runtime/native/build verification fails (`tsc` failure, ESLint error, or zero physical device builds).

| Domain | Score | Gate Verdict | Key Decisive Evidence |
|---|---|---|---|
| **Security & Multi-Tenancy** | **20 / 100** | **FAIL (NO-GO)** | `PHX-001`..`004` (4x P0 data/tenant leaks), `PHX-012` (60ms throttle TTL), `PHX-007`, `PHX-008`, `PHX-013`..`018` |
| **Tasks, Projects & Approvals** | **30 / 100** | **FAIL (NO-GO)** | `PHX-001`, `PHX-002`, `PHX-020` (`duplicateTask` skips gates), `PHX-021` (assignee turns off proof/GPS/client approval), `PHX-022`, `PHX-023` |
| **HRMS & Payroll** | **15 / 100** | **FAIL (NO-GO)** | `PHX-024` (`P2002` payslip crash on 2nd/reversal run), `PHX-025` (retro/reversal SoD bypass), `PHX-026` (`decideLinkedApproval` bypass/race), `PHX-005`, `PHX-027` |
| **Attendance & Location** | **52 / 100** | **FAIL (Blocked)** | Core `runWithEmployeeLock` works, but Web exports fail `401` (`PHX-035`), time tracking editable post-approval (`PHX-009`), `16` Float cols (`PHX-028`), QR/GPS hardware unverified (`PHX-036`) |
| **Database & Performance** | **45 / 100** | **FAIL (NO-GO)** | Schema validates cleanly, but `onDelete: Cascade` on payroll/audit ledgers + `787` unindexed `*Id` FKs (`PHX-033`) + Redis 3-retry quit (`PHX-032`) |
| **Infrastructure & CI/CD** | **42 / 100** | **FAIL (NO-GO)** | Pre-deploy PG backup good, but `Dockerfile:62` hits `/live`, no auto-rollback, single-VPS SPOF, CI skips Web/Mobile/PG/Redis (`PHX-034`), dev `NODE_ENV` fallback (`PHX-018`) |
| **Web Frontend** | **48 / 100** | **FAIL (Build Fail)** | `317/317` unit tests pass, but **`npx tsc --noEmit` fails with `10` errors** (`PHX-037`), CSV export/import fails `401` (`PHX-035`), `3,787`L TaskDetailDrawer uses `alert()` |
| **Mobile Native Application** | **35 / 100** | **FAIL (Store-Blocked)** | Static checks & `90/102` mocked suites pass (`12` skipped), **ESLint fails (`2` errors)**, Android FCM & QR ML Kit `PROPOSED`, iOS `'APNS'` token rejected by backend (`PHX-036`), `0` device builds |
| **AI & Automations** | **55 / 100** | **CONDITIONAL (Unsafe Unthrottled)** | Funnels through domain services, but 60ms throttle risks cost runaway (`PHX-012`), disabled modules still trigger active automations (`PHX-031`), SSRF DNS TOCTOU (`PHX-030`) |
| **WhatsApp Integration** | **58 / 100** | **CONDITIONAL (Needs Consolidation)** | Normalized identity works for core chat, but STOP/START uses `slice(-10)` suffix collision (`PHX-029`), 3 split webhook controllers, external Meta policy unverified |
| **Billing & Wallets** | **62 / 100** | **CONDITIONAL** | Atomic wallets & personal billing verified, but seat limits bypass on `reactivateMember`/`convertGuestToMember` (`PHX-015`), ledger cascade risk (`PHX-033`), float nano math (`PHX-031`) |
| **Product UI/UX & Parity** | **50 / 100** | **NEEDS SIMPLIFICATION** | `40+` fallback nav items (`PHX-038`), `6` browser `alert()` dialogs, dual reporting/billing portals (`PHX-037`), fake Slack parity claim (`PHX-038`) |

---

## 2. Executive Answers to All 18 Founder Questions (§36)

1. **Is Intellix.Bot currently safe for real enterprise customers?**  
   **No.** Ten `P0` defects expose confidential `PRIVATE`/`RESTRICTED` projects, enable cross-workspace task injection (`PHX-001`), break rate limiting (`PHX-012`), allow employees to delete task completion proofs (`PHX-021`), and risk payroll fraud or run crashes (`PHX-024`, `PHX-025`, `PHX-026`).
2. **Which previously reported critical issues remain unresolved?**  
   - **Departments & Workload Private Leaks** (`PHX-003`, `PHX-004` — still leaking `PRIVATE`/`RESTRICTED` project tasks)
   - **Direct Subtask ID Private Project Leak** (`PHX-002` — partial fix misses unjoined `parentTask` lookups)
   - **HRMS Expenses, Benefits & Performance Governance Bypass (`AUD-03`/`05`/`06`)** (`PHX-026` — `decideLinkedApproval` bypass, swallowed errors, decision race)
   - **Task Approval Non-Atomic Creation Hold (`AUD-02`/`08`)** (`PHX-020`)
   - **Redis 3-Retry Permanent Disconnect (`AUD-07`)** (`PHX-032`), **CI/CD Gap (`AUD-09`)** (`PHX-034`), **Non-RFC-7807 Errors (`AUD-10`)** (`PHX-038`), **Mobile Native Blockers** (`PHX-036`), and partial fixes in checklists (`PHX-023`), recruitment/offboarding (`PHX-027`), templates (`PHX-010`), time tracking (`PHX-009`), and HR doc scopes (`PHX-005`).
3. **Which new critical (`P0`) issues were discovered?**  
   - `PHX-001`: `duplicateTask` accepts cross-workspace `targetTaskListId` (`tasks.service.ts:5649-5685`)
   - `PHX-012`: Global rate-limit TTL set to `60` ms instead of `60000` ms (`app.config.ts:17`, `.env.example:18`)
   - `PHX-020` (duplicate facet): `duplicateTask` bypasses `approvalGate.created`/`assign`
   - `PHX-021`: Assignees can turn off `requiresCompletionProof`, `requiresLocationVerification`, and `requiresClientApproval` directly in `updateTask` (`tasks.service.ts:3620-3669`)
   - `PHX-024`: `HrmsPayslip @@unique([workspaceId, payslipNumber])` crashes (`P2002`) second/off-cycle/post-reversal payroll runs (`hrms-payroll-runs.service.ts:2032`)
   - `PHX-025`: Retro payroll adjustments and full payroll run reversals bypass Maker-Checker separation of duties (`hrms-payroll-runs.service.ts:2421-2705`)
4. **Which modules are genuinely production-ready?**  
   **None across the entire platform are unreservedly enterprise-ready end-to-end**, because shared cross-cutting defenses (`PHX-012` 60ms throttle, `PHX-018` `NODE_ENV` dev default, `PHX-032` Redis disconnect, `PHX-033` schema cascades/missing indexes, `PHX-034` `/live` probe & no rollback) affect every module. Internally within their own domain logic, **`Wallets` / `CentralWallet` concurrency guards**, **`PayrollCalculator` Decimal core**, **`Attendance.runWithEmployeeLock` punch locking**, **`MyWorkplace` self-service payslip binding**, **`Dashboards` authorization**, and **mobile/OpenAPI drift scripts** demonstrate strong production-caliber design.
5. **Which modules only look complete?**  
   - **Payroll Runs & Retro Adjustments**: Comprehensive screens & Decimal calculator exist, but `PHX-024` crashes on re-runs/off-cycle runs and `PHX-025` allows single-person payroll alteration.
   - **Mobile App Stores & Native Plugins**: `88+` screens, `1,383` passing Jest tests, and Kotlin/Swift files exist, yet Android FCM & QR ML Kit are blocked (`PROPOSED`), iOS push emits `'APNS'` tokens rejected by the backend (`PHX-036`), and zero hardware builds ran.
   - **Cloudflare Web Deployment (`open-next.config.ts`) & Slack Parity Registry (`featureParityRegistry.ts:331`)**: Config/registry entries exist without installed adapters (`10` Web TS errors) or backend Slack integration.
6. **Which features are broken or inaccessible?**  
   - Web Attendance Adjustment Ledger CSV Export & Bulk Import Template Downloads fail with `401` (`PHX-035`).
   - Second / off-cycle / post-reversal Payroll Run finalization in the same month crashes with `P2002` (`PHX-024`).
   - Mobile Android Push Notifications, Mobile iOS Push Notifications (rejected by backend), and Mobile Android QR Attendance Scanning (`PHX-036`).
   - `web-frontend` `npx tsc --noEmit` (`10` errors) and `mobile-frontend` ESLint (`2` errors).
7. **Which features should be simplified or removed?**  
   - Collapse `navigation-fallback.ts`'s `40+` items across `12` groups into progressive persona-focused sections (Report `19`).
   - Merge duplicate reporting stacks (`Reports` / `ProductivityViews` vs `Analytics`) and dual billing portals (`portal.service` vs `modular-portal.service`).
   - Delete dead `web-frontend/src/lib/api-client.ts`, split `TaskDetailDrawer.tsx` (`3,787`L) eliminating all `6` browser `alert()` popups, and remove false Slack entry in `featureParityRegistry.ts`.
8. **Which mobile features are blocked by native implementation?**  
   - **Android Push Notifications (`AtmpPushModule.kt:64-81`)** — Firebase Messaging SDK `PROPOSED`.
   - **Android QR Attendance Scanner (`AtmpQrScannerModule.kt:46-55`)** — CameraX/ML Kit SDK `PROPOSED`.
   - **iOS Push Notifications (`AtmpPlatformModules.swift:222-230` vs `push-transport.service.ts:257-265`)** — protocol mismatch (`'APNS'` rejected with `APNS_DIRECT_NOT_SUPPORTED`).
   - **Background GPS, Camera, Mic, Keystore & Offline Replay** — written in source, **unverified on any physical device build**.
9. **What can cause financial loss?**  
   - `PHX-025` (self-approved retro salary adjustments & unilateral payroll reversals), `PHX-026` (expense double-approval races & approval bypass), `PHX-015` (free seats via `reactivateMember`/`convertGuestToMember`), `PHX-012` (unthrottled AI/WhatsApp/SMS floods), `PHX-011` (shared unpartitioned Google Maps quota exhaustion), `PHX-028`/`PHX-031` (float rounding drift in attendance & AI billing), `PHX-033` (cascade deletion of financial ledgers).
10. **What can cause customer data exposure?**  
    - `PHX-002` (subtask direct-ID private leak), `PHX-003` (department tasks/reports leak), `PHX-004` (workload aggregates `PRIVATE` projects), `PHX-007` (search leaks `projectId: null` lists & internal attachments), `PHX-008` (activity CSV leaks PII phone/email + CSV formula injection), `PHX-014` (`EXTERNAL_CLIENT` missing restricted scope), `PHX-027` (public careers portal exposes suspended workspaces), `PHX-039` (`getSharedReportByToken` serves `PRIVATE` reports), `PHX-016` (stale org permission cache & suspended org gaps).
11. **What can cause incorrect attendance or payroll?**  
    - `PHX-024` (`P2002` payslip crash blocks replacement/off-cycle runs), `PHX-025` (unreviewed retro adjustments), `PHX-028` (`16` `Float` attendance/leave/retro columns drift vs `Decimal`), `PHX-009` (post-approval time entry modification), `PHX-035` (`401` breaks Web adjustment export & bulk import template downloads).
12. **What can cause unexpected server expenses?**  
    - `PHX-012` (60 ms throttle fails to stop abusive loops hitting GPT/Whisper LLM tokens, WhatsApp/SMS APIs, and heavy analytics queries), `PHX-011` (global shared Google Maps API quota enables single-tenant Geocoding/Places billing spikes), `PHX-031` (active automations firing endlessly for disabled modules).
13. **What will break first as customer usage increases?**  
    1. **Auth, AI & Report floods** under `60ms` throttle TTL (`PHX-012`).
    2. **Transient Redis disconnections** dropping locks/cache permanently after `3` retries (`PHX-032`).
    3. **Task board, project-member & location history PostgreSQL queries** slowing down on **`787` unindexed `*Id` FK columns** (`PHX-033`), compounded by single-VPS API+PG+Redis+worker contention (`PHX-034`).
14. **What are the top 20 most important fixes?**  
    1. Fix `@nestjs/throttler` TTL (`60` -> `60000` ms) (`PHX-012`)  
    2. Validate `targetTaskListId` workspace & enforce gates on `duplicateTask` (`PHX-001`, `PHX-020`)  
    3. Lock `requiresCompletionProof`, GPS & client approval fields from assignee `updateTask` (`PHX-021`)  
    4. Fix `assertTaskReadable` direct subtask parent inheritance (`PHX-002`)  
    5. Filter `PRIVATE`/`RESTRICTED` projects from Departments (`PHX-003`) & Workload (`PHX-004`)  
    6. Include `runNumber` in `HrmsPayslip` `payslipNumber` (`PHX-024`)  
    7. Enforce Maker-Checker SoD on retro payroll adjustments & reversals (`PHX-025`)  
    8. Route HRMS Expenses/Benefits/Performance atomically via `decideLinkedApproval` (`PHX-026`)  
    9. Add `EXTERNAL_CLIENT` to `restricted-scope.service.ts` (`PHX-014`) & fix search leaks (`PHX-007`)  
    10. Fix role reset/rank-0/org-cache eviction & invite overwrite/suspended org checks (`PHX-013`, `PHX-016`)  
    11. Require `NODE_ENV` fail-closed validation (`PHX-018`) & fix Redis reconnect loop (`PHX-032`)  
    12. Change `onDelete: Cascade` -> `Restrict` on payroll/audit/AI models & add core FK indexes (`PHX-033`)  
    13. Lock client portal `decideApproval` (`PHX-022`), checklist assignee/team scopes (`PHX-023`), time entry immutability (`PHX-009`), & personal template ownership (`PHX-010`)  
    14. Fix HR employee doc scope (`PHX-005`), recruitment/exit SoD, & `ACTIVE` careers filter (`PHX-027`)  
    15. Fix activity CSV PII/formula escaping (`PHX-008`) & `PRIVATE` report share-token check (`PHX-039`)  
    16. Lock seat quotas on `reactivateMember` & `convertGuestToMember` (`PHX-015`)  
    17. Replace WhatsApp `slice(-10)` STOP/START lookup with E.164 normalization (`PHX-029`) & gate automations on enabled modules (`PHX-031`)  
    18. Fix Web CSV `401` `localStorage.getItem('token')` downloads (`PHX-035`) & resolve `10` Web TS errors (`PHX-037`)  
    19. Switch Docker `HEALTHCHECK` to `/health/ready`, add auto-rollback & multi-target CI (`PHX-034`)  
    20. Unblock/align mobile push (`APNS`/FCM), QR scanner (`PROPOSED` SDKs), ESLint errors & run physical device builds (`PHX-036`, `PHX-038`).
15. **What automated tests are required before release?**  
    Live PostgreSQL + Redis CI multi-tenant security IDOR tests, payroll `P2002`/SoD concurrency tests, real Redis failover tests, Playwright Web E2E covering CSV export/import downloads (`0` TS errors), zero-skipped Mobile Jest/ESLint suite + signed Android/iOS physical device test protocol, and `k6` load benchmarks (detailed in [Report 22](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/22_TEST_COVERAGE_AND_REGRESSION_TEST_PLAN.md)).
16. **What product decisions require founder approval?**  
    OTP provider docs, mobile native Firebase/ML Kit `PROPOSED` approval, iOS APNs-vs-FCM architecture, SMB single-owner vs strict two-person payroll SoD, Web hosting target (Docker vs Cloudflare OpenNext), reporting/billing consolidation, and launch scope (detailed in [Report 26](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/26_OPEN_FOUNDER_AND_PRODUCT_DECISIONS.md)).
17. **What is the minimum safe scope for the initial production launch?**  
    After completing **Phases 1–4, 9, 10, and 13** (critical P0 security, RBAC/multi-tenant fixes, DB `Restrict` + indexes, Web `tsc`/CSV fix, Redis/CI/healthcheck), the safest **V1 Launch Scope** is **Web SaaS Core: Workspaces, Tasks, Checklists, Projects, Approvals & Basic Attendance Logs** — keeping **Payroll Finalization, Mobile App Store release, and Field GPS enforcement** held behind feature flags until Phases 5, 6, and 11 (hardware QA + OTP docs) finish.
18. **What must be completed before declaring the platform enterprise-ready?**  
    Full completion of **Phases 1–14**, signed resolution of all `9` Founder Decisions (`Report 26`), zero `P0`/`P1` open vulnerabilities verified by an independent re-test against live PostgreSQL+Redis+Device binaries, and reproducible load test evidence for multi-tenant scale.

---

# 02 — Repository Architecture and Module Inventory

> **Audit**: Intellix.Bot — Project Phoenix  
> **Git Baseline**: Branch `fix/bugs-and-misc-improvements` @ Commit `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Status**: Read-only forensic architecture and inventory mapping

---

## 1. Executive Architecture Reality Check

Documentation in [`PROJECT.md`](../../PROJECT.md) and [`.ai/CONTEXT.md`](../../.ai/CONTEXT.md) still contains stale Phase 0 / "blocked mobile" references (`PHX-038` / `AUD-10`). The **actual inspected codebase** comprises a multi-surface SaaS platform:

1. **Backend (`backend/`)**: NestJS API + in-process interval/outbox workers, Prisma ORM over PostgreSQL (398 models, 83 migration directories), Redis (cache, Socket.IO adapter, throttler/session consumer), Socket.IO realtime gateway, R2/local storage drivers, OpenRouter AI engine, WhatsApp Cloud / IntellixAPI connectors, Automation Studio, Report Center, and Razorpay/Stripe + Manual billing engines.
   - Inventory count: **48 domain modules** under `backend/src/modules/`, **669 source files**, **79 controllers** (~1,761 route handlers), **271 services**, 4 primary auth/RBAC/platform guards, and 1 WebSocket gateway.
2. **Web Frontend (`web-frontend/`)**: Next.js App Router application (`package.json` declares `next ^16.5.1` / `react ^19.3.1`, though local `node_modules` currently contains `next 14.2.35` / `react 18.3.1`), configured for Cloudflare Workers via OpenNext (`open-next.config.ts`, `wrangler.jsonc`), **164** `page.tsx`/`layout.tsx` files across **120 page routes**.
3. **Mobile Frontend (`mobile-frontend/`)**: React Native (0.81 / Expo plugin `withAtmpNative.js`) application with **428** files under `src/`, **88** `*Screen*.tsx` files + 6 root screens, generated OpenAPI client (`src/api/generated/openapi.ts`), offline FIFO outbox queue + sync engine, plus **15 Kotlin native modules** (Android) and **3 Swift native files** (`AtmpNative` iOS), with a browser preview harness (`web-preview/`).
4. **Contracts & Infrastructure**: OpenAPI spec (`contracts/api/openapi.json`), deployment script (`infrastructure/deploy/deploy-backend.sh`), offsite encrypted backup & restore drill scripts (`infrastructure/backup/`), Dockerfiles (`backend/Dockerfile`, `backend/compose.yaml`), and single CI workflow (`.github/workflows/backend-ci.yml`).

---

## 2. System Architecture Diagram

```mermaid
flowchart LR
    subgraph Clients["Untrusted Client Layer"]
        WEB["Web App (Next.js / OpenNext Cloudflare Workers)\n120 Routes | In-Memory JWT + HttpOnly Refresh Cookie"]
        MOB["Mobile App (React Native / AtmpNative)\nKeychain/Keystore Refresh Vault + Offline Outbox"]
        WA_USR["WhatsApp End Users & Workspace Admins\nVoice / Text / Interactive Replies"]
        MCP_EXT["External MCP Clients\nBearer Token JSON-RPC (/api/v1/mcp)"]
    end

    subgraph Edge["API & Realtime Edge (Single VPS Deployment in Production)"]
        PROXY["Nginx + Cloudflare Edge"]
        API["NestJS Backend API (:4000 /api/v1/*)\nJwtAuthGuard + PermissionGuard + PlatformAdminGuard\nThrottler (60ms default TTL bug)"]
        WS["RealtimeGateway (Socket.IO /realtime)\nSubscriptionService Room Authorization"]
    end

    subgraph CoreDomains["Backend Domain Modules (48 Modules)"]
        IAM["Auth, Google OAuth, MFA, People, Invitations\nOrganizations, Workspaces, RBAC, Teams"]
        WORK["Tasks, Unified Tasks, Task Settings, Task Relations\nProjects, Clients, Checklists, Approvals, Ideas"]
        PEOPLE_OPS["HR Attendance, Biometric Webhooks, Field Duty\nHRMS (20+ sub-domains), Location Intelligence"]
        AUTO_AI["AI Engine (OpenRouter), AI Control Center\nAutomation Studio, Integration Hub, WhatsApp Assistant"]
        COMM["Notification Engine V2, Report Center, Reports\nDashboards, Analytics, Workload, Data Retention"]
        BILL["SaaS Core, Billing (Razorpay/Stripe/Manual)\nCentral Wallet + Holds, Modular Billing, Platform Admin"]
    end

    subgraph Workers["In-Process Background Loops (Same API Container)"]
        OUTBOX["OutboxService (Poll Interval)"]
        RET["LocationRetentionService & DataRetentionService"]
        SCHED["AutomationRuntimeService, ReportWorker,\nWhatsAppInboundWorker, NotificationEngine Sweeps"]
    end

    subgraph DataInfra["Data & External Providers"]
        PG[("PostgreSQL 16 (Prisma)\n398 Models | 83 Migrations")]
        REDIS[("Redis 7.2\nCache / WA Sessions (Permanent disconnect after 3 retries)")]
        R2[("Cloudflare R2 / Local Disk Uploads\n+ Encrypted DB Backups")]
        EXT_API["External APIs:\nOpenRouter, IntellixAPI / Meta WA Cloud, Google Maps/Calendar,\nRazorpay, Stripe, Workspace SMTP, Remote MCP Servers"]
    end

    WEB -->|HTTPS JSON + Cookie| PROXY --> API
    MOB -->|HTTPS JSON + Bearer| PROXY
    WEB <-->|WebSocket| WS
    MOB <-->|WebSocket| WS
    WA_USR -->|Meta / Intellix Webhook| PROXY
    MCP_EXT -->|JSON-RPC| PROXY

    API --> IAM & WORK & PEOPLE_OPS & AUTO_AI & COMM & BILL
    WS --> IAM
    Workers --> CoreDomains

    CoreDomains --> PG
    CoreDomains --> REDIS
    CoreDomains --> R2
    CoreDomains --> EXT_API
```

---

## 3. Backend Module Inventory (`backend/src/modules/` — 48 Modules)

| Domain Group | Module | Files | Controllers / Gateways | Notes & Audit Status |
|---|---|---:|---|---|
| **Identity & Access** | `auth` | 43 | `AuthController`, `AccountSecurityController`, `GoogleController` | Phone+OTP, Password, MFA/TOTP, Google OAuth, Sessions, RestrictedScope (`PHX-014`, `PHX-017`, `PHX-018`) |
| | `users` | 5 | `UsersController` | `/users/me` profile, avatar, onboarding flag |
| | `organizations` | 5 | `OrganizationsController` | Multi-workspace orgs, org members/roles (`PHX-016` stale cache) |
| | `workspaces` | 11 | `WorkspacesController` | Workspace CRUD, switching, seat checks, guest conversion (`PHX-014`, `PHX-015`) |
| | `invitations` | 5 | `InvitationsController` | Email/WhatsApp/link invitations (`PHX-016`) |
| | `people` | 11 | `PeopleController`, `TeamAccessController`, `ActivationController` | People directory, team-access policy, account activation |
| | `rbac` | 14 | `RolesController` | 320 permission keys, custom roles, overrides, scoping (`PHX-013`) |
| | `teams` | 4 | `TeamsController` | Workspace/org teams (`HIER-009` unified scoping partially repaired) |
| | `user-context` | 4 | `UserContextController` | Bootstraps web/mobile permissions, module visibility, nav registry |
| **Core Work Management** | `tasks` | 23 | `TasksController` | Unified creation, AI creator (`ai-task-creator`), completion engine (`PHX-001`, `PHX-002`, `PHX-006`, `PHX-020`, `PHX-021`) |
| | `projects` | 7 | `ProjectsController` | Public/Private/Restricted projects, access control (`PHX-019`) |
| | `task-lists` | 4 | `TaskListsController` | Project & inbox task lists |
| | `folders` | 4 | `FoldersController` | Project folder hierarchy |
| | `task-statuses` | 5 | `TaskStatusesController` | Workspace workflow statuses |
| | `task-relations` | 4 | `TaskRelationsController` | Dependencies, relationships, watchers |
| | `task-settings` | 8 | `TaskSettingsController` | Policies, reminders, due-date automation sweeps (`PHX-006`) |
| | `custom-fields` | 6 | `CustomFieldsController` | Scoped custom fields & formulas |
| | `labels` | 4 | `LabelsController` | Workspace & task labels |
| | `checklists` | 4 | `ChecklistsController` | Task checklists, proof submissions & review queue (`PHX-023`) |
| | `approvals` | 23 | `ApprovalsController` | Approval Engine v2 gates (`CREATION`, `ASSIGNMENT`, `START`, `STATUS`, `COMPLETION`, `REOPEN`, `MILESTONE`) |
| | `time-tracking` | 4 | `TimeTrackingController` | Timers & time entries (`PHX-002`, `PHX-009`) |
| | `clients` | 6 | `ClientsController` | External client portal & deliverables approvals (`PHX-022`) |
| | `ideas` | 15 | `IdeasController`, `IdeaAiController` | Ideation pipeline, AI structuring, review & task conversion |
| **Operations, HR & Location** | `departments` | 4 | `DepartmentsController` | Hierarchy, members, department tasks/reports (`PHX-003` critical leak) |
| | `workload` | 4 | `WorkloadController` | Team capacity & workload matrix (`PHX-004` critical leak) |
| | `hr` | 34 | `HrController`, `AttendanceOperationsController`, `AttendanceWebhookController` | Attendance v3, geofencing, QR/selfie, biometric webhook, crew, leave (`PHX-005`) |
| | `hrms` | 49 | `HrmsController`, `MyWorkplaceController`, `HrmsPortalAdminController`, `HrmsPublicCareersController` | Employee lifecycle, payroll, retro, loans, recruitment, offboarding (`PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`) |
| | `location-intelligence` | 19 | `LocationIntelController` | Consent-gated GPS tracking, visits, geofence events, routes, Google quota (`PHX-011`, `PHX-028`) |
| **AI, Automations & Integrations** | `ai` | 39 | `WorkspaceAiController`, `PlatformAiController`, `PlatformAiControlController`, `WorkspaceAiControlController`, `WorkspaceAiBillingController` | OpenRouter gateway, credits/nano billing (`PHX-031`), rate caps, voice transcription |
| | `automations` | 16 | `AutomationsController`, `AutomationWebhookController`, `PlatformAutomationsController` | Visual quick rules, webhooks, outbox-driven runtime (`PHX-031`) |
| | `integrations` | 11 | `FilesController` | R2/local file uploads & downloads, platform integrations |
| | `integrations-hub` | 46 | `WorkspaceIntegrationsController`, `PersonalIntegrationsController`, `IntegrationCallbacksController`, `McpServerController`, `PlatformHubController`, `WhatsAppInboundController` | Google Calendar, WhatsApp Cloud, SMTP, MCP Client/Server, WhatsApp AI Assistant (`PHX-029`, `PHX-030`) |
| **Reporting, Alerts & Platform** | `dashboards` | 11 | `DashboardsController` | Widget layouts, Smart Action Center, custom dashboards |
| | `analytics` | 4 | `AnalyticsController` | Personal, project, department & org analytics |
| | `reports` | 32 | `ReportsController`, `GeneratedReportsController`, `ReportBuilderController`, `ReportTemplatesController`, `ReportInsightsController`, `ReportAiController` | **Duplicate systems**: Legacy Reports + Report Center (`PHX-039`) |
| | `notifications` | 30 | `NotificationsController`, `WorkspaceNotificationsController`, `NotificationWebhooksController` | Engine V2, WebPush/FCM (`PHX-036`), SMTP, WhatsApp webhooks, escalation rules |
| | `activity` | 4 | `ActivityController` | Workspace activity feed & CSV export (`PHX-008`) |
| | `productivity-views` | 4 | `ProductivityViewsController` | Today/Upcoming/Overdue, Saved Views & Workspace Search (`PHX-007`) |
| | `audit` | 3 | `AuditController` | Hash-linked workspace audit logs |
| | `onboarding` | 6 | `OnboardingController` | Guided setup wizard & workspace onboarding checklist |
| | `saas` | 45 | `BillingController`, `ModularBillingController`, `PlatformAdminController`, `PlatformNotificationsController`, `ImpersonationSessionController`, `CustomerPortalControllers` | Subscriptions, Razorpay/Stripe/Manual, Wallets & Holds, Platform Super Admin |
| **Platform Core & Data** | `events` | 5 | — (Outbox service) | PostgreSQL transactional outbox polling dispatcher |
| | `realtime` | 4 | `RealtimeGateway` | Socket.IO gateway with subscription authorization |
| | `data-retention` | 6 | `DataRetentionController` | Retention sweeps, legal hold, zip/CSV export |
| | `backups` | 5 | — (Monitor/crypto utils) | R2 backup status & AES-256-GCM encryption utilities |
| | `infrastructure` | 10 | `PlatformDatabasesController` | External database registry with pinned DNS SSRF guard |
| | `health` | 2 | `HealthController` | `/health`, `/health/live`, `/health/ready` (`PHX-034`) |
| | `system` | 3 | `SystemController` | System info & default admin seeding |

---

## 4. Duplicate Systems & Orphaned Code Identified (§04)

| System Pair / Dead Artifact | Locations | Observation | Risk |
|---|---|---|---|
| **Two Reporting Subsystems** | `ReportsController` (`reports/controllers/reports.controller.ts`) vs Report Center (`reports/center/*`) | Both execute live queries, share links, and export files; legacy `shareToken` lacks a strict visibility check (`PHX-039`), while Report Center uses SQL visibility predicates (`report-access.service.ts`). | Security inconsistency & maintenance drag |
| **Four WhatsApp Webhook Entrypoints** | 1. `/integrations/webhooks/whatsapp` (`WhatsAppInboundController`)<br>2. `/integrations/webhooks/whatsapp/platform/:key`<br>3. `/integrations-hub/webhooks/whatsapp/:id` (`IntegrationCallbacksController`)<br>4. `/webhooks/notifications/whatsapp` (`NotificationWebhooksController`) | Split across `integrations-hub` and `notifications`, plus legacy outbound helpers in `auth/providers/intellix/intellix.service.ts` vs `whatsapp-cloud.service.ts` (including differing phone match logic in `PHX-029`). | Divergent signature/consent handling |
| **Two Billing Modes** | Classic Plan/Wallet (`BillingController` / `BillingService`) vs Modular Add-on/Seat Billing (`ModularBillingController` / `ModularBillingService`) | Both active in `BillingPage.tsx` (`ModularBilling` wrapping `LegacyBilling`). Overlaps on subscription state, renewals, and coupon handling. | Complex renewal & UI state |
| **Two HR Directory / Document Surfaces** | Core `hr/services/employees.service.ts` vs `hrms/services/hrms-employees.service.ts` | Both manage Employee records & documents (`PHX-005` missing scope guard exists only on the older `hr` controller path while `hrms` checks `resolveVisibleEmployeeIds`). | Authorization bypass on legacy `/employees/:id/documents` route |
| **Dead Web API Client & Broken Endpoints** | `web-frontend/src/lib/api-client.ts` | Zero active callers (`0` imports verified across `web-frontend/src`); calls wrong `/departments?...` routes instead of `/workspaces/:workspaceId/departments` and `PATCH .../manager` instead of `POST`. | Developer confusion if imported |
| **Inaccessible / Stale Advertised Feature** | `mobile-frontend/src/access/featureParityRegistry.ts:331-335` | Advertises connecting **Slack** in Web Integrations Hub; no Slack connector exists in `integrations-hub/catalog.ts`. | Customer expectation mismatch |
| **Frontend Raw Fetch Auth Mismatch** | `AdjustmentLedgerPanel.tsx:51`, `ImportWizardPanel.tsx:161` | Reads `localStorage.getItem('token')`, whereas `src/lib/api/client.ts:71-85` keeps tokens only in memory (`accessToken`) and purges `localStorage`. | Broken attendance ledger CSV export & template downloads (`PHX-035`) |

---

## 5. Frontend & Infrastructure Surface Inventory

- **Web Frontend (`web-frontend/src/app/` — 120 `page.tsx` routes)**:
  - Public & Auth (17 routes): `/`, `/login`, `/register`, `/verify-otp`, `/forgot-password`, `/auth/callback`, `/select-workspace`, `/onboarding`, `/careers/[workspaceSlug]`, `/invitations/accept`, `/invitations/client/accept`, `/activate`, plus marketing/legal (`/about`, `/features`, `/pricing`, `/contact`, `/help`, `/privacy`, `/terms`, `/attendance-module`, `/tasks-module`).
  - Core Work & Ops (29 routes): `/dashboard`, `/dashboards`, `/tasks`, `/tasks/[taskId]`, `/my-tasks`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects`, `/projects/[projectId]`, `/calendar`, `/checklists`, `/templates`, `/approvals`, `/ideas`, `/archive`, `/trash`, `/departments`, `/departments/[departmentId]`, `/workload`, `/activity`, `/analytics`, `/reports`, `/reports/analytics`, `/reports/approvals`, `/clients`, `/client-portal`, `/client-portal/reports`.
  - Attendance, HRMS & Location (37 routes): `/attendance/*` (10), `/leave` (1), `/my-workplace` (1), `/hrms/*` (18), `/location-intelligence/*` (7).
  - Automations, Integrations, Settings, Account, Billing & Super Admin (37 routes): `/automations/*` (3), `/integrations/*` (5), `/alerts-wallet`, `/notifications`, `/people`, `/members`, `/settings/*` (5), `/billing`, `/workspaces`, `/account`, `/affiliate`, `/support`, `/super-admin/[[...section]]`.
- **Mobile Frontend (`mobile-frontend/src/` — 88 `*Screen*.tsx` + 6 root screens)**:
  - Organized under 5-tab Tenant shell (`TenantNavigator.tsx`) + `AuthNavigator.tsx`, backed by `AtmpNative` Kotlin (15 files) and Swift (3 files + ObjC bridge) modules.
  - Native capabilities blocked by unapproved `PROPOSED` dependencies (`PHX-036`): Android FCM push (`@react-native-firebase/messaging`), Android embedded QR scanning (`com.google.mlkit:barcode-scanning`), and iOS end-to-end push (`APNS_DIRECT_NOT_SUPPORTED` on backend).
- **Database (`backend/prisma/`)**: **398** Prisma models across **11,346** lines and **83** migration folders (`78` quoted before earlier session; actual filesystem count in `steps/460` is 83 directories).

---

# 03 — Previous Audit Regression Verification

> **Audit**: Intellix.Bot — Project Phoenix  
> **Scope**: Re-verification of historical audit findings across `PROJECT_ISSUE_AUDIT_2026_12_14.md` (`AUD-01..10`), `organizational-hierarchy` (`HIER-001..030`), `RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md` (`SEC-001..010`, `MSW-001..009`), `ATTENDANCE_MODULE_AUDIT.md` (`BUG-01..19`), `COMPLETION_ENGINE_2_REMEDIATION_REPORT.md` (`F1..F13`), `NOTIFICATIONS_MEMBER_LIFECYCLE_REPORT.md` (`N1..N15`), `MEMBER_LIFECYCLE_UPGRADE_REPORT.md` (`P0-1..4`, `P1-1..7`, `P2-1..3`), `NOTIFICATION_COMMAND_CENTER_REPORT.md` (`NCC P0-1..4`, `P1-1..6`, `P2-1..3`), and `MOBILE_NATIVE_PLATFORM_READINESS_REPORT.md` (`DEC-369`).  
> **Rule**: Codebase evidence overrides commit messages and prior remediation reports. Where Postgres E2E/native device runs were not executed in this read-only session, source-fixed items are strictly classified `FIXED IN SOURCE — RUNTIME UNVERIFIED`.

---

## 1. Status Definitions

- `FIXED AND VERIFIED`: Inspected in current source AND directly covered by passing executed unit/integration checks in this session.
- `FIXED IN SOURCE — RUNTIME UNVERIFIED`: Fix confirmed in source inspection; full DB E2E, browser session, or real-device execution was not performed here.
- `PARTIALLY FIXED`: Primary vector resolved, but bypasses, sibling methods, or missing sub-checks remain.
- `NOT FIXED`: Vulnerable or broken behavior still present identically in source.
- `REGRESSION DETECTED`: Previously repaired behavior broke again or drifted.
- `FIX INTRODUCED NEW ISSUE`: Remediation created a side-effect defect.
- `UNABLE TO VERIFY`: Outside read-only inspection scope (e.g., physical iOS/Android builds or production server runtime).

---

## 2. Executive & 2026-12-14 Targeted Issue Audit (`AUD-01` – `AUD-10`)

Source document: [`docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md`](../../docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md) (uncommitted).

| Original ID | Previous Behavior | Current Behavior Observed | Evidence | Status | New Phoenix ID |
|---|---|---|---|---|---|
| `AUD-01` | `duplicateTask` writes `dto.targetTaskListId` with zero workspace/project lookup | Still writes `dto.targetTaskListId || original.taskListId` verbatim with no lookup | `tasks.service.ts:5649-5685` | `NOT FIXED` | `PHX-001` |
| `AUD-02` | `duplicateTask` bypasses `approvalGate.created` & `approvalGate.assign` | Neither `approvalGate.created` nor `assign` is called; drops `completionEvidenceRules` & subtasks | `tasks.service.ts:5660-5785` | `NOT FIXED` | `PHX-020` |
| `AUD-03` | HRMS `decideExpenseClaim`/`decideLoanOrAdvance` bypass linked `ApprovalEngine` request | `decideExpenseClaim` & `decideLoanOrAdvance` still reconcile directly without `decideLinkedApproval`; same in `decideRecommendation`, `decideRequisition`, `actOnOffer`, `decideExit` | `hrms-expenses-benefits.service.ts:393-427, 662-688` | `NOT FIXED` | `PHX-026`, `PHX-027` |
| `AUD-04` | Global throttler `ttl` defaults to `60` (60 ms in `@nestjs/throttler` v5) | `app.config.ts:17` and `app.module.ts:79` still pass `60` (ms) as default global TTL | `app.config.ts:17`, `env.validation.ts:60` | `NOT FIXED` | `PHX-012` |
| `AUD-05` | Expense/loan decision updates read state outside tx then update by `id` only | Non-atomic read-then-update remains unchanged; racing approve/reject corrupts state | `hrms-expenses-benefits.service.ts:436-440, 697-738` | `NOT FIXED` | `PHX-026` |
| `AUD-06` | Expense/loan creation swallows workflow submission failures silently | Creation still catches and discards workflow submission errors (`catch`) | `hrms-expenses-benefits.service.ts:348-374, 606-629` | `NOT FIXED` | `PHX-026` |
| `AUD-07` | `RedisService` permanently stops retrying after 3 attempts in all envs | `retryStrategy` still returns `null` after 3 retries regardless of `NODE_ENV` | `redis.service.ts:28-33` | `NOT FIXED` | `PHX-032` |
| `AUD-08` | `createTask` persists task/assignments before `approvalGate.created` hold | Creation commits task before applying approval hold | `tasks.service.ts:1099-1237` | `NOT FIXED` | `PHX-020` |
| `AUD-09` | CI checks only backend unit/build on `backend/**`; ignores DB E2E, web, mobile | `.github/workflows/backend-ci.yml` unchanged | `.github/workflows/backend-ci.yml:1-56` | `NOT FIXED` | `PHX-034` |
| `AUD-10` | Governance docs stale (`Phase 0`); custom `{ error, meta }` instead of RFC 7807 | Still returns `{ success: false, error, meta }` and stale doc states remain | `http-exception.filter.ts:118`, `PROJECT.md` | `NOT FIXED` | `PHX-038` |

---

## 3. Organizational Hierarchy & RBAC Audit (`HIER-001` – `HIER-030`)

Source document: [`docs/audits/organizational-hierarchy/00_EXECUTIVE_SUMMARY.md`](../../docs/audits/organizational-hierarchy/00_EXECUTIVE_SUMMARY.md).

| Original ID | Previous Behavior | Current Behavior Observed | Evidence | Status | Remaining Risk / Phoenix ID |
|---|---|---|---|---|---|
| `HIER-001` | Direct-ID task reads & checklists queue bypassed `PermissionScope` & project privacy | `assertTaskReadable` & `ChecklistsService.listReviewQueue` added scoping, **but** `assertTaskReadable` omits `parentTask` pre-load when `readScope === ALL` / `assignments` pre-loaded (`deleteTaskComment`, `deleteTaskAttachment`, `TimeTrackingService`), and `listReviewQueue` omits `teamReportUserSet` | `task-read-policy.helper.ts:234-240, 264-305`, `checklists.service.ts:2559-2566` | `PARTIALLY FIXED` | `PHX-002`, `PHX-023` |
| `HIER-002` | Activity feed & export leaked `PRIVATE`/`RESTRICTED` projects | `ActivityFeedService` filters by readable projects/tasks, **but** `exportActivity` gates only on `ACTIVITY_VIEW`, leaks actor emails/phones, and lacks CSV formula escaping | `activity-feed.service.ts:952-1023` | `PARTIALLY FIXED` | `PHX-008` |
| `HIER-003` | HR documents & attendance approvals omitted reporting scope | `HrmsEmployeesService.getProfile`/`listDirectory` & `AttendanceService.approveAttendance` enforce visible scopes; **legacy `hr/services/employees.service.ts` `uploadEmployeeDocument`/`deleteEmployeeDocument` still omit scope** | `hrms-employees.service.ts:352`, `hr/services/employees.service.ts:519, 571` | `PARTIALLY FIXED` | `PHX-005` |
| `HIER-004` | Unprotected `getModuleDisableImpact` & unrestricted file asset download | Both endpoints now require `@CurrentUser`, workspace membership, and resource access validation (`assertCanReadAsset`) | `workspaces.controller.ts`, `files.controller.ts:231-241` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-005` | Reporting hierarchy strictly 1-hop (`reportingManagerId` only) | Multi-hop reporting graph traversal implemented in `AuthorizationService` / `EmployeesService` with hierarchy cycles check (`HrmsEmployeesService.assertNoEmployeeManagerCycle`) | `hrms-employees.service.ts:143` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-006` | 13+ notification `eventKey` dot-vs-underscore mismatches | `NotificationEngineService.directMap` aligned to canonical dotted registry keys | `notification-engine.service.ts:258-332` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-007` | Org suspension/removal left active `WorkspaceMembership` | `OrganizationsService` now cascades/checks workspace impact, **but** `suspendMember`/`reactivateMember`/`removeMember` still omit `authz.invalidateOrganizationCache` | `organizations.service.ts:543-860` | `PARTIALLY FIXED` | `PHX-016` |
| `HIER-008` | `ORG_INHERITED` bypassed scope & granted `OWNER_ONLY_PERMISSIONS` | `AuthorizationService` filters out `OWNER_ONLY_PERMISSIONS` on `ORG_INHERITED` paths, **but** `validateDelegationCeiling` still skips checks when `actorRank === 0` or on org custom role scope | `authorization.service.ts:682, 1072-1096, 1388-1420` | `PARTIALLY FIXED` | `PHX-013` |
| `HIER-009` | Orphaned Org-only `Team` vs `PermissionScope.TEAM` | `Team`/`WorkspaceMembership` semantics bridged in `AuthorizationService.managedTeamScope`; `TeamsController` routes active | `authorization.service.ts:113, 1913`, `teams.controller.ts` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-010` | Task & subtask creation bypassed `TASK_ASSIGN` & project assignee checks | `createTask`, `createSubtask` (both Dev & Prisma paths), and `AiTaskCreatorService` call `assertCanAssignTaskTargets` & project checks; **`duplicateTask` still bypasses** | `tasks.service.ts:4458-4605`, `ai-task-creator.service.ts:750-767` | `PARTIALLY FIXED` | `PHX-001`, `PHX-020` |
| `HIER-011` – `HIER-012` | Multi-edge cycle checks & cache invalidation in Departments/Hierarchy | Cycle detection & cache invalidation implemented; missing cache invalidation remains in Org/Invite paths | `organizations.service.ts`, `invitations.service.ts` | `PARTIALLY FIXED` | `PHX-016` |
| `HIER-013` | Socket.IO `SubscriptionService` skipped task/dept scopes | `RealtimeGateway` & `SubscriptionService` enforce project/task/workspace room checks | `realtime.gateway.ts`, `subscription.service.ts` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-014` | `PRIVATE` project creator list discrepancy, guest batch bug, ADMIN leak | `ProjectAccessService` retains `project.createdBy` override even after removal (`:634, 753`), and `RESTRICTED` detail vs list asymmetry remains | `project-access.service.ts:622-634, 724-753` | `PARTIALLY FIXED` | `PHX-019` |
| `HIER-015` | Automations `ASSIGN_USER` & `ROUND_ROBIN` bypassed RBAC/project scope | `AutomationActionsService` now runs every action as rule owner via domain services (`assertAllowed` + `TasksService` / `assignUsers`), closing RBAC bypass | `automation-actions.service.ts:116-214` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | Requires runtime test when rule module is disabled (`PHX-031`) |
| `HIER-016` | `AnalyticsService` leaked `PRIVATE` projects & unscoped tasks | `getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview` now enforce `projectAccess.getAccessibleProjectIds`; **`DepartmentsService.getDepartmentTasks`/`getDepartmentReports` & `WorkloadService` still leak!** | `analytics.service.ts:596-623`, `departments.service.ts:1223`, `workload.service.ts:28-56` | `PARTIALLY FIXED` | `PHX-003`, `PHX-004` |
| `HIER-017` | Project `customPermissions` bypassed workspace RBAC | `ProjectAccessService` evaluates intersection with workspace permissions | `project-access.service.ts` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `—` |
| `HIER-018`–`HIER-022` | Manager validation, depth caps, Private WS listing, People dual-perm split, Registry emitters | Remediated in backend services; `Workload`/`Departments` direct task endpoints missed | Various core services | `PARTIALLY FIXED` | `PHX-003`, `PHX-004` |
| `HIER-023` | No inbound WhatsApp task creation; mobile missing modules | Inbound WhatsApp Assistant (`WhatsAppInboundWorker` + `DraftingService` + `ConversationService`) is implemented in source; Mobile remains `Web-only by design` for complex admin in `featureParityRegistry.ts` | `whatsapp-assistant-drafting.service.ts`, `featureParityRegistry.ts` | `FIXED IN SOURCE — RUNTIME UNVERIFIED` | `PHX-029`, `PHX-036` |
| `HIER-024` | Web `route-access.ts` missing route gates | `route-access.ts` now covers `/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks`, `/hrms/*`, `/location-intelligence/*`, `/billing`, etc. | `web-frontend/src/lib/workspace/route-access.ts:34-123` | `FIXED AND VERIFIED` | Covered by web unit tests |
| `HIER-030` | Mobile `tsc --noEmit` failed with 6 TypeScript errors | Re-executed `cd mobile-frontend && npm run typecheck` in this session: **0 TypeScript errors** | Observed in Task-549 run (`npm run typecheck`) | `FIXED AND VERIFIED` | `eslint` fails on 2 `import/order` issues (`PHX-038`) |

---

## 4. Security, Module Switch, Task Completion, Notifications & Attendance Audits

| Audit Group | Original IDs | Current Verification Summary | Status | Remaining / Related Findings |
|---|---|---|---|---|
| **Module Switch & RBAC** (`RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`) | `SEC-001`..`SEC-010`, `MSW-001`..`MSW-009` | Global permission registry parity verified (**320 keys** synced via `check:permissions-drift`). `HrmsAccessService`, `ProjectAccessService` (`PUBLIC`/`PRIVATE`), `ActivityFeedService`, `ProductivityViewsService` search (`TASKS`), `ModuleContext`, `capabilities.ts` hardened. Residual gaps remain in `DepartmentsService` tasks/reports (`PHX-003`), `WorkloadService` (`PHX-004`), `Recruitment.decideRequisition` (`PHX-027`), `ProjectAccess` `RESTRICTED` list/detail & `createdBy` (`PHX-019`), `ProductivityViews` `projectId: null` TaskLists (`PHX-007`). | `PARTIALLY FIXED` | `PHX-003`, `PHX-004`, `PHX-007`, `PHX-019`, `PHX-027` |
| **Attendance Module Audit** (`ATTENDANCE_MODULE_AUDIT.md`) | `BUG-01`..`BUG-19` | `BUG-01` (server time authoritative vs client timestamps), `BUG-02` (payroll period closing check in `finalizeRun`), `BUG-03` (`runWithEmployeeLock` inside `$transaction`), `BUG-04` (`/attendance/employees` hooks order), `BUG-06` (`overtimeRequiresApproval` check in `calculateRun`), `BUG-16` (`<QrSvgRenderer>` rendered on `attendance/devices/page.tsx`) fixed in source. **Residual**: Float precision in `AttendanceMonthlySummary`/`AttendanceRecord.payableUnits`/`HrmsAttendancePeriodSnapshot` (`PHX-028`), raw `localStorage.getItem('token')` breaking `AdjustmentLedgerPanel`/`ImportWizardPanel` downloads (`PHX-035`), Android QR scanner/Push `MISSING_PROPOSED_SDK` (`PHX-036`). | `PARTIALLY FIXED` | `PHX-028`, `PHX-035`, `PHX-036` |
| **Completion & Approval Engine 2.0** (`F1`..`F13`) | `F1`..`F13` | `TaskCompletionEngineService` enforces transactional `completionCycle` CAS locking, Evidence V2, readiness separation, Approval Engine `AsyncLocalStorage` `applying` guard & `drift` check. **Residual**: `updateTask` still allows assignee with `TASK_UPDATE` to turn off proof/location/client-approval flags (`PHX-021`); `duplicateTask` bypasses creation/assignment holds (`PHX-020`); `createTask` non-atomic hold (`PHX-020`). | `PARTIALLY FIXED` | `PHX-020`, `PHX-021`, `PHX-022`, `PHX-023` |
| **Notifications Overhaul & Member Lifecycle** (`N1`..`N15`, `P0-1..4`, `P1-1..7`, `P2-1..3`, `NCC`) | Notification Engine V2, Seat Tx, Activation, Self-Service (`DEC-350`, `DEC-353`, `DEC-367`) | Transactional seat check on invitation acceptance (`InvitationsService`), `/activate` flow, outbox subscriber mapping, `WalletsService` `lockAll` + low-balance alert in same tx (`wallets.service.ts:64-177`) verified fixed in source. **Residual**: `WorkspacesService.reactivateMember` skips seat check on `SUSPENDED` (`PHX-015`); `convertGuestToMember` lacks hierarchy/owner/override cleanup (`PHX-015`); mobile native push blocked (`PHX-036`). | `PARTIALLY FIXED` | `PHX-015`, `PHX-016`, `PHX-029`, `PHX-036` |
| **Tasks Settings / Reminders / Personal Workspace** (`DEC-368`) | Global reminder dispatch, Personal billing, Time tracking, Templates | `dispatchWorkspaceDueReminders` now scoped by workspace (`task-settings.controller.ts:109-117`); `PersonalBilling` & `PortalService.personalOverview` restricted to personal owner (`portal.service.ts:48-78`); `TasksService` comment/attachment delete checks author+perm. **Residual**: `deleteTaskTemplate` misses `PERSONAL` creator check (`PHX-010`), `listTaskTimeEntries` leaks all users' hours (`PHX-009`), `deleteTaskComment`/`Attachment` affected by parent-project omission in `assertTaskReadable` (`PHX-002`). | `PARTIALLY FIXED` | `PHX-002`, `PHX-006`, `PHX-009`, `PHX-010` |
| **Mobile Native Readiness** (`DEC-369`) | Native push, QR scanner, Camera, Location, Offline outbox | Keychain/Keystore vault (`CredentialVault.ts`), FIFO outbox revalidating scope/epoch (`syncEngine.ts`), foreground service (`AtmpLocationService.kt`), iOS AVFoundation QR scanner verified in source. Android FCM Push, Android ML Kit QR scanner, and Backend direct APNs transport remain blocked (`PHX-036`). | `PARTIALLY FIXED` | `PHX-036`, `PHX-038` |

---

# 04 — Multi-Tenant Security and IDOR Audit

> **Audit**: Intellix.Bot — Project Phoenix  
> **Scope**: Workspace isolation, organization boundary enforcement, IDOR vectors, parent-child inheritance, file/cache/WebSocket/search/export/AI/automation tenant isolation.

---

## 1. Executive Verdict

Multi-tenant isolation has strong pockets (`FilesController.assertCanReadAsset`, `RealtimeGateway`/`SubscriptionService`, `WalletsService.lockAll`, `HrmsAccessService.resolveVisibleEmployeeIds`), **but critical cross-boundary leaks remain open inside single-workspace and cross-workspace code paths**, disqualifying the platform from enterprise multi-tenant sign-off until fixed.

Most severe findings:
- **`PHX-001` (P0)**: Cross-workspace/cross-project `TaskList` linking during task duplication.
- **`PHX-002` (P0)**: Subtasks of `PRIVATE`/`RESTRICTED` parent projects bypass privacy enforcement in direct-ID sub-resource calls.
- **`PHX-003` & `PHX-004` (P0)**: `DepartmentsService` and `WorkloadService` dump `PRIVATE` and `RESTRICTED` project tasks, analytics, and time entries to unauthorized workspace members.

---

## 2. Detailed Security Findings

### `PHX-001` — Cross-Workspace / Cross-Project Destination Linking on Task Duplication
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source + historical probe `AUD-01`)
- **Affected Platform**: Backend (`Tasks`)
- **Location**: `backend/src/modules/tasks/services/tasks.service.ts:5649-5685` (`duplicateTask`)
- **Root Cause**: `targetTaskListId = dto.targetTaskListId || original.taskListId` is persisted verbatim on `tx.task.create` while retaining `original.workspaceId` and `original.projectId`. No DB lookup confirms that `targetTaskListId` belongs to `original.workspaceId` or a project accessible to the actor.
- **Current Behavior**: Supplying any foreign UUID for `targetTaskListId` creates an incoherent cross-workspace link. Deleting that destination list in Workspace B can cascade-affect Workspace A tasks depending on relation rules.
- **Expected Behavior**: Resolve `targetTaskListId` inside `original.workspaceId`, verify active list + project access (`create_edit_tasks`), and align `projectId` cleanly.
- **Plain-Language Founder Explanation**: When copying a task, someone can attach the copy into another company's or secret project's task list if they guess or obtain that list's ID.
- **Regression Tests Required**: Cross-tenant HTTP E2E test posting `targetTaskListId` from Workspace B and from an inaccessible `PRIVATE` project in Workspace A expecting `403`/`404`.

### `PHX-002` — Subtask Parent-Project Privacy Bypass in `assertTaskReadable`
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source)
- **Affected Platform**: Backend (`Tasks`, `Time Tracking`)
- **Location**: `backend/src/modules/tasks/services/task-read-policy.helper.ts:234-240, 264-305` (`assertTaskReadable`); callers at `tasks.service.ts:8435` (`deleteTaskComment`), `:8958` (`deleteTaskAttachment`), `time-tracking.service.ts:631, 720, 803, 908`
- **Root Cause**: `assertTaskReadable` evaluates `task.parentTask?.projectId` *before* checking `needsHydration` (`:234-240`), and when `readScope === PermissionScope.ALL` or `task.assignments !== undefined`, `needsHydration` evaluates to `false` (`:264-275`). If a caller fetches a subtask (`parentTaskId` set, `projectId` null or matching) *without* including `parentTask` in its Prisma `select`/`include`, `assertTaskReadable` fails to inspect the parent's `PRIVATE`/`RESTRICTED` project!
- **Business & Security Impact**: A workspace member with `TASK_READ: ALL` or comment/attachment/time-entry rights who is **excluded from a `PRIVATE` project** can read time logs or delete comments/attachments on subtasks inside that private project by ID.
- **Expected Behavior**: Whenever `task.parentTaskId` is non-null and `task.parentTask` is missing, force hydration (`needsHydration = true`) regardless of `readScope`.
- **Plain-Language Founder Explanation**: Subtasks should inherit the lock of their confidential parent project, but several actions forgot to load the parent project before checking the lock—leaving the back door open.

### `PHX-003` — `DepartmentsService` Leaks `PRIVATE`/`RESTRICTED` Project Tasks & Reports
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source)
- **Affected Platform**: Backend (`Departments`)
- **Location**: `backend/src/modules/departments/services/departments.service.ts:1223-1251` (`getDepartmentTasks`), `:1256-1365` (`getDepartmentReports`)
- **Root Cause**: Both methods check only `authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW | DEPARTMENT_VIEW_REPORTS, { workspaceId })` and run unbounded `prisma.task.findMany/count({ where: { departmentId, deletedAt: null } })` with zero filtering by `resolveTaskReadContext` or `ProjectAccessService.getAccessibleProjectIds`.
- **Affected Roles**: Any member/viewer with `DEPARTMENT_VIEW` or `DEPARTMENT_VIEW_REPORTS`.
- **Business & Security Impact**: Unauthorized users can list tasks (titles, assignees, due dates, project prefixes) and executive metrics belonging to `PRIVATE`/`RESTRICTED` projects (e.g., M&A, layoffs, executive HR tasks) simply by viewing a department page/endpoint.
- **Plain-Language Founder Explanation**: Opening any department tab lets employees view secret project tasks and stats tagged to that department, even if they are blocked from those private projects.

### `PHX-004` — `WorkloadService` Leaks Restricted Project Tasks & Hours
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source)
- **Affected Platform**: Backend (`Workload`)
- **Location**: `backend/src/modules/workload/services/workload.service.ts:28-56` (`workloadLimit`), `:183-217` (`getWorkspaceWorkload`)
- **Root Cause**: On `WORKLOAD_READ: ALL`, `workloadLimit()` returns `null`; on `TEAM`/`DEPARTMENT`, it returns `{ userIds }` without `projectIds`. `getWorkspaceWorkload` never filters `task.findMany` against `ProjectAccessService.getAccessibleProjectIds`, and returns `timeEntries` totals across all projects of those users.
- **Business & Security Impact**: Exposes task counts, estimated minutes, and logged hours from `PRIVATE`/`RESTRICTED` projects, plus allows `query.projectId` probing against inaccessible private projects.
- **Plain-Language Founder Explanation**: The team workload screen reveals work hours and tasks happening inside hidden, confidential projects.

### `PHX-005` — Unscoped HR Document Upload & Permanent Deletion (`hr` Service)
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Affected Platform**: Backend (`HR`)
- **Location**: `backend/src/modules/hr/services/employees.service.ts:513-539` (`uploadEmployeeDocument`), `:565-588` (`deleteEmployeeDocument`)
- **Root Cause**: While `listEmployeeDocuments` and `downloadEmployeeDocument` enforce `getVisibleEmployeeIdsForScope`, `uploadEmployeeDocument` and `deleteEmployeeDocument` check `PermissionKey.EMPLOYEES_MANAGE` at workspace level without verifying `employeeId` is within the actor's visible scope.
- **Business & Security Impact**: A department/team-scoped HR coordinator can upload forged documents onto, or permanently delete documents from, executives or employees in other departments.

### `PHX-006` — Unvalidated Relational Foreign Keys on Task Creation, Update & Approval Policy
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Affected Platform**: Backend (`Tasks`, `Task Settings`)
- **Location**: `tasks.service.ts:859-860, 912, 955-995` (`createTask`), `:3620-3669` (`updateTask`); `task-settings.service.ts:424-451` (`updateApprovalPolicy`)
- **Root Cause**: Client-supplied `taskGroupId`, `milestoneId`, `approvalWorkflowId`, `labelIds`, `watcherIds`, `visibleClientIds` (on tasks) and `defaultApprovalWorkflowId` (on approval policy) are not verified to belong to the active workspace/project before persistence.

### `PHX-007` — Search Leaks `projectId: null` Task Lists & Internal Project Attachments
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/productivity-views/services/productivity-views.service.ts:570-580, 672-685` (`searchWorkspace`)
- **Root Cause**: TaskList search runs for any user with `taskScope !== OWN && taskScope !== NO_ACCESS` using `OR: [{ projectId: null }, ...]`, exposing workspace `projectId: null` lists to `ASSIGNED`/restricted users, and `projectAttachment` search lacks internal-only attachment visibility filtering.

### `PHX-008` — Activity CSV Export PII Exposure & Formula Injection
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/activity/services/activity-feed.service.ts:952-1023, 1055` (`exportActivity`)
- **Root Cause**: Gated only on `ACTIVITY_VIEW`; includes `actor.email || actor.phoneNumber` in CSV output; `escapeCsv` does not prefix `'` before leading `=`, `+`, `-`, `@` characters (whereas `HrmsEmployeesService.exportCsv` uses `sanitizeCsvCell`).

### `PHX-009` — Time Tracking Privacy Leak & Post-Approval Mutation
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/time-tracking/services/time-tracking.service.ts:655-657, 801-832, 928-941`
- **Root Cause**: `listTaskTimeEntries` returns all assignees' logged hours on a readable task without applying `TIME_TRACKING_READ` `OWN`/`TEAM`/`DEPARTMENT` scope restrictions. `updateTimeEntry`/`deleteTimeEntry` let creators edit or delete entries already marked `APPROVED`.

### `PHX-010` — Personal Task Template Deletion Missing Ownership Check
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/tasks/services/task-unified.service.ts:707-722` (`deleteTaskTemplate`)
- **Root Cause**: `updateTaskTemplate` (`:684`) rejects modifying another user's `PERSONAL` template, whereas `deleteTaskTemplate` checks only workspace/manage permissions and allows deleting another user's `PERSONAL` template.

### `PHX-011` — Global Cross-Tenant Google Maps Daily Quota Counter
- **Severity**: **P2 — Medium** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/location-intelligence/services/location-google.service.ts:157-163` (`assertUnderLimit`)
- **Root Cause**: Daily provider usage row is keyed only by `{ day, provider: 'GOOGLE_MAPS', kind }` with no `workspaceId`, so one high-volume tenant exhausts geocoding/maps quota for every company on the SaaS platform.

### `PHX-039` — Legacy `ReportsService.getSharedReportByToken` Misses `PRIVATE` Visibility Guard
- **Severity**: **P2 — Medium** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/reports/services/reports.service.ts:524-537, 571-596`
- **Root Cause**: `shareReport` can generate/retain a `shareToken` without forcing `visibility = 'SHARED'`. Meanwhile `getSharedReportByToken` (`:584`) only checks `formatted.sharedWithUserIds` when `formatted.visibility === 'SHARED'`, permitting an unauthorized workspace reader holding a leaked token to run a `PRIVATE` report definition (data still passes user report scope, but definition/metadata leak).

---

## 3. Verified Tenant Isolation Controls Working in Source
- `FilesController.assertCanReadAsset` (`files.controller.ts`): Verified active membership, workspace boundary, and module/scope access before presigning or downloading.
- `RealtimeGateway` & `SubscriptionService` (`realtime.gateway.ts`, `subscription.service.ts`): Enforces workspace/project/task membership on Socket.IO room joins and evicts stale workspace sockets on switch/revocation.
- `WalletsService.lockAll` + `CentralWalletService` (`wallets.service.ts:64-70`): Row-level `SELECT ... FOR UPDATE` serialized by workspace in fixed order (`PROMO -> PREPAID -> CASH`).
- `NotificationDeliveryService` & `HrmsEmployeesService.exportCsv`: Scoped queries and formula-safe CSV export (`sanitizeCsvCell`).

---

# 05 — Authentication, RBAC and Permission Matrix

> **Audit**: Intellix.Bot — Project Phoenix  
> **Scope**: Authentication flows, rate limiting, environment secret guards, RBAC delegation hierarchy, restricted member types (`GUEST`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`), cache invalidation, and Role × Action Authorization Matrix.

---

## 1. Authentication & Security Infrastructure Findings

### `PHX-012` — Global Rate-Limit Window Defaults to 60 Milliseconds (`AUD-04`)
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source + `AUD-04` runtime throttler probe)
- **Location**: `backend/src/config/app.config.ts:17`, `backend/src/app.module.ts:79`, `backend/src/config/env.validation.ts:60`, `backend/.env.example:18`
- **Root Cause**: `THROTTLE_TTL` defaults to `60` (intended as seconds), while `@nestjs/throttler` v5 interprets `ttl` in **milliseconds** (`60_000` is one minute).
- **Business & Security Impact**: Every endpoint without an explicit `@Throttle({ default: { ttl: 60_000, ... } })` override enforces 120 requests per 60 ms (~2,000 req/s per IP), leaving public, webhook-adjacent, search, export, and operational APIs practically unthrottled against brute-force or DoS floods. (Auth login/OTP endpoints have explicit `60_000` ms overrides.)

### `PHX-017` — Non-Atomic OTP Resend Race & Optional OAuth Nonce
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/auth/services/challenge.service.ts:260-276` (`resend`); `backend/src/modules/auth/services/google-oauth.service.ts:267-269` (`nativeLogin`)
- **Root Cause**:
  1. `ChallengeService.resend()` reads `old.status === 'CONSUMED'`, updates non-atomically (`updateChallenge` without `updateMany` conditional status check), then issues a new OTP with `enforceCooldown: false`. Parallel requests to `/resend` bypass the cooldown and trigger multiple paid WhatsApp/Email OTP dispatches.
  2. `GoogleOAuthService.nativeLogin` passes `allowMissingNonce: !input.nonce`, relaxing replay protection if mobile clients omit a nonce.

### `PHX-018` — `NODE_ENV` Defaults to `Development`, Weakening Fail-Closed Security Switches
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/config/env.validation.ts:25, 428-470`; consumers in `secret-box.service.ts:11-16`, `net-guard.ts:18-20`, `platform-admin.guard.ts:36-37`, `rate-limiter.service.ts`
- **Root Cause**: `EnvironmentVariables.NODE_ENV` defaults to `Environment.Development` if `NODE_ENV` is unset. Production secret checks (`SECRET_BOX` fallback key check, `PLATFORM_ADMIN_MFA_OPTIONAL`, `INTEGRATIONS_ALLOW_PRIVATE_NETWORK`) only harden strictly when `NODE_ENV === 'production'` or `'staging'`.
- **Expected Behavior**: Fail startup when `NODE_ENV` is omitted in containerized/non-local runs, and never fall back to hardcoded dev secrets (`dev_test_otp_hash_secret_strictly_32_characters_long`) in `SecretBoxService`.

---

## 2. RBAC, Role Cloning & Membership Lifecycle Findings

### `PHX-013` — Delegation Ceiling, Role Reset & Org Role Privilege Escalation Gaps
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/rbac/services/roles.service.ts:116-128, 202-216, 669-702`; `backend/src/modules/rbac/services/authorization.service.ts:1388-1420`
- **Root Cause**:
  1. `RolesService.resetWorkspaceRoleToDefault` checks only `WORKSPACE_ROLES_UPDATE` — it omits the `OWNER` target protection guard and omits `assertCanDelegatePermissions`, permitting a subordinate role manager to reset an admin/restricted role cleanly outside their own permission ceiling.
  2. `AuthorizationService.validateDelegationCeiling` skips the workspace delegation check when `actorRank === 0` (`actorRank > 0` check ignores `0`!), and in the organization role branch ignores permission `scope` (`OWN` -> `ALL` escalation within a granted key!), `granted = false` entries, and `OWNER_ONLY_PERMISSIONS`.
  3. Org custom role create/update (`roles.service.ts:116-128, 202-216`) does not call `invalidateOrganizationCache`.

### `PHX-014` — `EXTERNAL_CLIENT` Omitted From Restricted Member Controls
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/auth/services/restricted-scope.service.ts:4, 29-42`; `roles.service.ts:744-756` (`assignRoleToMembers`)
- **Root Cause**: `RESTRICTED_MEMBER_TYPES` is hardcoded to `['GUEST', 'PROJECT_COLLABORATOR']`, excluding `EXTERNAL_CLIENT`. In addition, `RestrictedScopeService.taskOf()` resolves parent tasks only from `checklistId` and `itemId`, ignoring direct attachment, comment, dependency, or time-entry IDs when evaluated by restricted-scope middleware/helpers.

### `PHX-015` — Member Reactivation Seat Bypass & Guest Conversion Escalation Risk
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/workspaces/services/workspaces.service.ts:2532-2540` (`reactivateMember`), `:3049-3163` (`convertGuestToMember`)
- **Root Cause**:
  1. `reactivateMember` only runs `checkSubscriptionSeatAvailability` if `membership.status !== 'SUSPENDED'` (`:2532`), allowing unlimited suspended accounts to be reactivated above paid seat caps!
  2. `convertGuestToMember` checks `MEMBERS_UPDATE` without owner protection or `assertCanManageMember`, skips seat check if already `ACTIVE`, and fails to clear prior `memberPermissionOverride` rows from guest status.

### `PHX-016` — Organization & Invitation Cache Invalidation / Suspension Gaps
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `organizations.service.ts:543-860`; `invitations.service.ts:1788-1808, 1849, 1913-1956`
- **Root Cause**: `OrganizationsService.suspendMember`/`reactivateMember`/`removeMember` and `InvitationsService.acceptInvitation` (org branch) omit `authz.invalidateOrganizationCache`. Org invite acceptance fails to check if the organization is suspended and omits org-owner protection; reusable workspace invite links overwrite an active member's role while retaining old overrides.

### `PHX-019` — `RESTRICTED` Project Access Asymmetry & Persistent Creator Override
- **Severity**: **P2 — Medium** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/projects/services/project-access.service.ts:622-634, 724-753`
- **Root Cause**: A user with `PROJECT_UPDATE: ALL` (without `PROJECT_MANAGE_MEMBERS`) is denied listing a `RESTRICTED` project in `getAccessibleProjectIds`, yet can read its details directly by ID (`:622-629`). Separately, `project.createdBy === userId` (`:634, 753`) bypasses `ProjectMember` removal forever.

---

## 3. Discovered Role & Permission Registry Summary

- **Permission Keys**: **320 keys** synced cleanly across `backend/src/modules/rbac/constants/permissions.constant.ts` and `mobile-frontend/src/access/permissionKeys.generated.ts` (verified via `check:permissions-drift`).
- **Scopes Confirmed in Codebase (`PermissionScope`)**: `ALL`, `DEPARTMENT`, `TEAM`, `SELECTED_PROJECTS`, `ASSIGNED`, `OWN`, `NO_ACCESS`.
- **Roles Discovered**:
  - Workspace system roles: `OWNER`, `ADMIN`, `MANAGER`, `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_ADMIN`, `HR_MANAGER`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, `MEMBER`, `VIEWER`, `GUEST`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`, `TEAM_LEADER` (partially mapped via custom/team-access rules — see Open Decision `FND-008`), plus custom cloned workspace & organization roles.
  - Platform Super Admin roles (`PlatformRole`): completely isolated via `PlatformAdminGuard` requiring active `PlatformAdmin`, IP/network check, and TOTP MFA step-up (except when `PLATFORM_ADMIN_MFA_OPTIONAL=true` in local dev).

---

## 4. Complete Role × Capability Matrix (Backend Enforced vs Frontend Gated vs Gaps)

> Legend: `ALL` = Full workspace | `DEPT` = Managed/own department(s) | `TEAM` = Direct/transitive reports & teams | `SEL_PROJ` = Assigned/managed projects | `ASSIGN` = Assigned/created/watched | `OWN` = Self only | `NO` = Denied | `GAP` = Security defect observed in backend

| Role / Capability | View Tasks | Create / Update Tasks | Delete Tasks | Manage Approvals | View / Manage Projects | Attendance Ops & Approve | HRMS Directory / Docs | Payroll Prepare & Approve | Billing & Wallet | Workspaces & Roles |
|---|---|---|---|---|---|---|---|---|---|---|
| **OWNER** | `ALL` | `ALL` | `ALL` | `ALL` (except maker-checker) | `ALL` | `ALL` (no self-approve) | `ALL` | `ALL` (`PHX-024/025` bugs) | `ALL` + owner-only | `ALL` + ownership transfer |
| **ADMIN** | `ALL` | `ALL` | `ALL` | `ALL` (no self-approve) | `ALL` | `ALL` (no self-approve) | `ALL` | Role-gated | View/Manage if granted | Cannot touch `OWNER`; `PHX-013` reset gap |
| **DEPARTMENT_HEAD / MANAGER** | `DEPT`/`TEAM` (`GAP` via `PHX-003/004`!) | `DEPT`/`TEAM` | `DEPT`/`OWN` | `TEAM`/`DEPT` | `SEL_PROJ`/`DEPT` | `TEAM`/`DEPT` | `DEPT` (`GAP`: `PHX-005` hr docs) | `NO` | `NO` | `NO` |
| **PROJECT_MANAGER** | `SEL_PROJ` | `SEL_PROJ` | `OWN`/Proj | `SEL_PROJ` | `SEL_PROJ` (Manage) | `OWN` | `NO` (Self-Service only) | `NO` | `NO` | `NO` |
| **HR_ADMIN / HR_MANAGER** | `NO`/`OWN` | `NO`/`OWN` | `NO` | HR workflows (`PHX-026/027` gaps) | `NO` | `ALL` (`no self-approve`) | `ALL` (`PHX-005`) | `NO` (unless Payroll role) | `NO` | Invited users only |
| **PAYROLL_MANAGER** | `NO`/`OWN` | `NO` | `NO` | Payroll approvals (`PHX-025` SoD gap!) | `NO` | View / Reconcile | View basic dir | Prepare & Approve (`PHX-024/025`) | `NO` | `NO` |
| **REPORTING_MANAGER** | `TEAM` (`GAP` `PHX-002/003/004`) | `TEAM` | `OWN` | `TEAM` | `SEL_PROJ` | `TEAM` | `TEAM` (`My Workplace` + team hub) | `NO` | `NO` | `NO` |
| **MEMBER** | `ASSIGN`/`TEAM` (`GAP`: `PHX-002/003/004/007`) | `OWN`/`ASSIGN` (`GAP`: `PHX-021` turn off proof) | `OWN` | Request only | Open/Assigned (`GAP`: `PHX-019`) | Self check-in (`My Workplace`) | Self-Service only (`/my-workplace`) | Self Payslips only (`My Workplace`) | Personal WS only (`NO` in org) | `NO` |
| **VIEWER** | `ASSIGN`/`ALL` read (`GAP`: `PHX-003/004`) | `NO` | `NO` | `NO` | Read | Self check-in if enabled | Self-Service only | Self Payslips | `NO` | `NO` |
| **GUEST / PROJECT_COLLABORATOR** | `SEL_PROJ` / `ASSIGN` | If proj-granted | `NO` | `NO` | `SEL_PROJ` | `NO` | `NO` | `NO` | `NO` | `NO` (`PHX-015` convert gap) |
| **EXTERNAL_CLIENT** | Visible client deliverables only | Client comment | `NO` | Client sign-off (`PHX-022` replay) | Client Portal (`/client-portal`) | `NO` | `NO` | `NO` | `NO` | `PHX-014` omitted from restricted list |

*Note on Custom Roles*: Custom roles cloned from system templates inherit `delegationCeiling` constraints, except `resetWorkspaceRoleToDefault` and `actorRank === 0` (`PHX-013`). Web (`route-access.ts`) and Mobile (`capabilities.ts` + `TenantNavigator.tsx`) align cleanly on route visibility (verified in source), except where backend APIs expose unauthorized project data via `Departments`/`Workload`/`Subtask` bypasses.

---

# 06 — Tasks, Projects, Checklists and Approvals

> **Audit Scope**: Task Management (`tasks`, `checklists`, `recurrence`, `dependencies`, `time-tracking`, `task-settings`), Project & Client Management (`projects`, `client-portal`), and the Governance/Approval Engine (`approvals`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-001`, `PHX-002`, `PHX-006`, `PHX-009`, `PHX-010`, `PHX-019`, `PHX-020`, `PHX-021`, `PHX-022`, `PHX-023`, `PHX-037`.

---

## 1. Module Coverage & Architectural Assessment

The Tasks, Projects, Checklists, Time Tracking, and Approvals stack forms the operational core of Intellix.Bot. It implements:
- Workspace-scoped task hierarchies (top-level tasks, multi-level subtasks, checklists, dependencies, custom fields, templates, and recurring generation).
- Public, `PRIVATE`, and `RESTRICTED` projects with role-based project membership (`ProjectMember`) and external client collaboration (`client-portal`).
- Configurable approval gates across lifecycle events (`CREATION`, `ASSIGNMENT`, `START`, `STATUS`, `COMPLETION`, `REOPEN`, `MILESTONE`) and time/checklist/client sign-off approvals.
- Task proof/evidence rules (`requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, `requiresClientApproval`) and time tracking (`time-tracking.service.ts`).

While substantial hardening occurred during previous remediation waves (e.g., centralizing read policies in `task-read-policy.helper.ts`, adding `project-access.service.ts`, and hardening checklist approvals), **five high-severity and critical gaps remain open**, primarily around write-path bypasses (cloning tasks, mutating proof rules mid-flight, relation-ID tenancy checks, non-atomic approval holds, and non-terminal client sign-off locks).

---

## 2. Lifecycle & Controls Audit

### 2.1 Task Lifecycle, Cloning, Relation Integrity & Proof Enforcement
- **Creation & Hold Workflows (`tasks.service.ts:1099-1237`)**: When a workspace or project policy enables a `CREATION` approval gate, creation enters an approval hold. However, hold registration and task state transition are not fully atomic, creating partial-state and duplicate-submission risk (`PHX-020` / historical `AUD-02`, `AUD-08`).
- **Task Duplication / Cloning (`tasks.service.ts:5649-5785`)**: `duplicateTask` has two critical defects:
  1. It accepts `targetTaskListId` without validating that the target task list belongs to the caller's authorized workspace, allowing cross-workspace task injection/copying (`PHX-001`, P0).
  2. It bypasses `approvalGate.created` and `approvalGate.assign`, drops subtasks, and drops evidence/proof configurations (`PHX-020`, P0).
- **Mid-Flight Evidence Rule Weakening (`tasks.service.ts:3620-3669`)**: `updateTask` allows an assignee with general `TASK_UPDATE` permission (without task-governance/manager authority) to turn off `requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, and `requiresClientApproval` (`PHX-021`, P0). An assignee can disable mandatory photo/GPS/client sign-off and immediately mark the task complete.
- **Unvalidated Cross-Tenant / Arbitrary Relation IDs (`tasks.service.ts:859-860,912,955-995,3620-3669`, `task-settings.service.ts:424-451`)**: Foreign relation IDs passed during task create/update and task-settings operations are not consistently verified for workspace/parent ownership (`PHX-006`, P1).
- **Subtask Direct-ID Access (`task-read-policy.helper.ts:234-240,264-305`, `tasks.service.ts:4441-4625`)**: `assertTaskReadable` checks direct task project visibility, but when invoked via direct subtask ID lookup where `parentTask` is not loaded or inherited onto the subtask's policy evaluation, private parent project authorization can be bypassed (`PHX-002`, P0).
- **Personal Task Templates (`task-unified.service.ts:707-722`)**: `deleteTaskTemplate` lacks a strict creator-ownership check on `PERSONAL` scope templates, allowing unauthorized deletion within the workspace (`PHX-010`, P1).

### 2.2 Checklists & Time Tracking
- **Checklists (`checklists.service.ts:1730-1744,2559-2566`)**:
  - `submitItemProof` skips the `assignedUserId` check whenever `!requiresApproval`, permitting non-assigned workspace users who know the item ID to attach/submit proof (`PHX-023`, P1).
  - `listReviewQueue` omits `teamReportUserSet` team-hierarchy filtering, leaking review queue items across teams (`PHX-023`, P1).
- **Time Tracking (`time-tracking.service.ts:655-657,801-832,928-941`)**:
  - `listTaskTimeEntries` lacks full read-scope / task-visibility filtering (`PHX-009`, P1).
  - Time entries remain mutable after approval (`post-approval mutation`), undermining billed hours and payroll feed integrity (`PHX-009`, P1).

### 2.3 Projects & External Client Portal
- **Public vs `PRIVATE` vs `RESTRICTED` Access (`project-access.service.ts:622-634,724-753`)**:
  - Listing vs detail access is asymmetric for `RESTRICTED` projects, and `createdBy` grants permanent unrevokable project creator access even after project role changes or membership removal (`PHX-019`, P2).
  - External search leaks unattached list items (`projectId: null`) and internal task attachments (`productivity-views.service.ts:570-580,672-685`, `PHX-007`, P1).
- **Client Portal Approvals (`client-portal.service.ts:799-839`)**:
  - `decideApproval` does not lock against already-terminal approval states (`APPROVED`/`REJECTED`), making client sign-off replayable or reversible after completion (`PHX-022`, P1).

### 2.4 Web UI Implementation Observations
- `web-frontend/src/components/tasks/TaskDetailDrawer.tsx` is a `3,787`-line monolith containing `6` native browser `alert()` calls for error/validation feedback (`PHX-037`, P2).

---

## 3. Detailed Findings

### PHX-001 — Cross-workspace task injection via `duplicateTask` `targetTaskListId`
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Tasks (`tasks`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/tasks.service.ts`
- **Exact line numbers**: `5649-5685`
- **Relevant function or component**: `TasksService.duplicateTask`
- **Root cause**: `targetTaskListId` from caller input is persisted or linked without verifying that the target `TaskList` belongs to the same `workspaceId` (and that the caller has write permission on the target list/project).
- **Current behavior**: A user with permission to duplicate a task in Workspace A can pass a `targetTaskListId` UUID belonging to Workspace B, creating cross-workspace record association/data injection.
- **Expected behavior**: Reject any `targetTaskListId` whose `TaskList.workspaceId !== currentWorkspaceId` or whose project fails caller write authorization.
- **Affected roles**: Any role permitted to duplicate tasks in Workspace A that guesses or obtains a `TaskList` ID in Workspace B.
- **Required conditions**: Possession of another workspace's `targetTaskListId`.
- **Business impact**: Integrity corruption across independent customer tenants; unauthorized content injection into another organization's board/list.
- **Security impact**: Cross-tenant write IDOR.
- **Founder explanation**: An employee in Company A who triggers "Duplicate Task" and swaps a hidden list ID can insert a copy of a task directly into Company B's task board.
- **Safe local verification procedure**: In an isolated local multi-tenant test, call the duplicate-task endpoint as a Workspace A member supplying Workspace B's `taskListId`; observe whether `403`/`404` is returned or a task is created in the foreign list.
- **Recommended fix**: Query `prisma.taskList.findFirst({ where: { id: targetTaskListId, workspaceId } })` inside `duplicateTask` before creation, fail with `NotFoundException`/`ForbiddenException` if absent, and enforce `PROJECT`/`TASK_CREATE` permissions on the resolved target project.
- **Regression tests required**: Integration test verifying cross-workspace `targetTaskListId` rejection and unauthorized target project rejection during task duplication.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-002 — Private parent project leak via direct subtask ID access
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Tasks (`tasks`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/helpers/task-read-policy.helper.ts`, `backend/src/modules/tasks/tasks.service.ts`
- **Exact line numbers**: `task-read-policy.helper.ts:234-240,264-305`; `tasks.service.ts:4441-4625`
- **Relevant function or component**: `assertTaskReadable` and direct-ID subtask callers
- **Root cause**: Subtask read checks evaluate visibility based on fields on the task row itself without consistently loading and checking the ancestor/parent task's project membership and privacy flags (`PRIVATE`/`RESTRICTED`).
- **Current behavior**: Users excluded from a `PRIVATE` parent project can access child/subtask records when targeting the subtask ID directly or when `parentTask` is omitted in the query projection.
- **Expected behavior**: Subtask authorization must resolve effective project ownership from the ancestor task chain and deny access unless the caller is authorized on both the subtask and its parent task/project.
- **Affected roles**: Restricted workspace members, external clients, guests, and non-members of `PRIVATE`/`RESTRICTED` projects.
- **Required conditions**: Subtask exists under a restricted/private parent task or project and caller queries by subtask ID directly.
- **Business impact**: Confidential project deliverables and task details inside restricted/private projects are exposed to unauthorized internal users or guests.
- **Security impact**: Horizontal/vertical project isolation bypass (IDOR).
- **Founder explanation**: Even if a parent project is marked Private (for example, an executive layoff or M&A project), a worker who learns the ID of a subtask inside it can open that subtask directly.
- **Safe local verification procedure**: Create a `PRIVATE` project with Task T1 (Admin-only) and Subtask ST1; authenticate as a non-member Employee in the same workspace and fetch ST1 by ID (`GET /tasks/:st1Id`).
- **Recommended fix**: Require `assertTaskReadable` to walk/join ancestor `parentTaskId` -> `project` visibility unconditionally, or denormalize and enforce synced `projectId` on subtasks while rejecting orphaned project mismatches.
- **Regression tests required**: Integration test asserting 403/404 for subtask reads/comments/attachments/updates when the caller lacks access to the parent task or `PRIVATE` project.
- **Dependencies**: Related to `PHX-006`.
- **Previously reported**: Yes (Tasks Audit — Private project/subtask authorization).
- **Current verification status**: `PARTIALLY FIXED` (see Report `03`).

---

### PHX-006 — Unvalidated foreign relation IDs across task creation, updates, and task settings
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Tasks & Task Settings
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/tasks.service.ts`, `backend/src/modules/task-settings/task-settings.service.ts`
- **Exact line numbers**: `tasks.service.ts:859-860,912,955-995,3620-3669`; `task-settings.service.ts:424-451`
- **Relevant function or component**: `TasksService.createTask`, `TasksService.updateTask`, `TaskSettingsService`
- **Root cause**: Several relational foreign keys (such as status, list, department, template, custom fields, or dependency/parent links) are bound directly from DTO inputs without uniform `{ id, workspaceId }` ownership checks prior to Prisma write.
- **Current behavior**: Supplying foreign or stale IDs can link cross-tenant entities, throw raw Prisma foreign-key errors, or attach unauthorized workspace resources.
- **Expected behavior**: Every foreign relation ID accepted by task create/update or settings endpoints must be validated against the active `workspaceId` (and entity visibility rules) inside the same transaction.
- **Affected roles**: Any role with `TASK_CREATE`, `TASK_UPDATE`, or `TASK_SETTINGS_MANAGE`.
- **Required conditions**: Attacker supplies a relation ID belonging to another workspace or unauthorized scope.
- **Business impact**: Corrupted references, failing UI renders, and cross-tenant metadata inference.
- **Security impact**: Cross-tenant reference injection / IDOR probing oracle.
- **Founder explanation**: When creating or editing a task, the server trusts certain connected IDs (like statuses, templates, or lists) without always double-checking that those IDs belong to the user's company.
- **Safe local verification procedure**: Pass another workspace's status/dependency/list UUID in task create/update DTOs during local integration tests.
- **Recommended fix**: Introduce a shared `TenantRelationValidator` helper enforcing `{ id, workspaceId }` membership for every optional and required foreign key on task & settings mutations.
- **Regression tests required**: Negative integration tests for every relation FK in task create/update and task-settings mutations using synthetic Tenant B IDs.
- **Dependencies**: Coordinates with `PHX-001`.
- **Previously reported**: Yes (`SEC-004` / Task Settings audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-009 — Time tracking privacy & post-approval mutation gaps
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Time Tracking (`time-tracking`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/time-tracking.service.ts`
- **Exact line numbers**: `655-657,801-832,928-941`
- **Relevant function or component**: `TimeTrackingService.listTaskTimeEntries` and update/delete handlers
- **Root cause**: `listTaskTimeEntries` queries time entries without enforcing `TASK_READ`/project-scope privacy rules, and update/delete paths do not block mutations once a timesheet/entry has reached approved state.
- **Current behavior**: Unauthorized viewers may read task time logs, and users can edit/delete time logs after manager approval has already been recorded.
- **Expected behavior**: Listing time entries must inherit `assertTaskReadable` + `TIME_TRACKING` scope (`OWN`/`TEAM`/`ALL`), and approved entries must be immutable unless formally reopened by an authorized approver with audit logging.
- **Affected roles**: Restricted workspace members, assignees, managers, payroll/billing reviewers.
- **Required conditions**: Caller holds task ID or modifies an approved time entry.
- **Business impact**: Tampering with billable hours or payroll overtime figures after sign-off; leakage of confidential project effort data.
- **Security impact**: Data integrity violation and read-scope bypass.
- **Founder explanation**: Employees can see time entries on tasks they should not inspect, and logged hours can still be changed even after a manager already approved them.
- **Safe local verification procedure**: Approve a time entry in local tests, then send an update/delete request for that entry as the employee; observe whether modification succeeds.
- **Recommended fix**: Gate `listTaskTimeEntries` through `assertTaskReadable` + scope filter, and reject `PATCH`/`DELETE` on entries where `approvalStatus === 'APPROVED'` (returning RFC problem details `409 Conflict`).
- **Regression tests required**: Integration tests checking time entry visibility isolation and immutability post-approval.
- **Dependencies**: Syncs with Payroll/Attendance exports.
- **Previously reported**: Yes (Tasks Audit — Time tracking privacy).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-010 — Personal task template deletion lacks creator ownership check
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Task Templates (`task-unified`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/task-unified.service.ts`
- **Exact line numbers**: `707-722`
- **Relevant function or component**: `TaskUnifiedService.deleteTaskTemplate`
- **Root cause**: Deletion verifies `workspaceId` and role permission (`TASK_TEMPLATE_MANAGE` or similar) but omits `createdById === actorId` verification when `scope === 'PERSONAL'`.
- **Current behavior**: Another workspace administrator/template-manager can view/delete another user's `PERSONAL` task template by template ID.
- **Expected behavior**: Templates scoped to `PERSONAL` must be modifiable and deletable exclusively by `createdById === actorId` (unless explicitly designated workspace-shared).
- **Affected roles**: Personal template creators vs other workspace managers/members.
- **Required conditions**: Target template has `scope = PERSONAL` and actor knows template ID.
- **Business impact**: Unauthorized destruction of individual productivity templates and privacy violation of personal checklists/notes.
- **Security impact**: In-tenant IDOR on personal objects.
- **Founder explanation**: Personal task templates created for one employee's own workflow can be deleted by someone else in the same workspace.
- **Safe local verification procedure**: Create a `PERSONAL` task template as User A; invoke delete as User B (Admin/Manager) in the same workspace.
- **Recommended fix**: Enforce `if (template.scope === 'PERSONAL' && template.createdById !== actorUserId) throw new ForbiddenException(...)`.
- **Regression tests required**: Unit/integration test validating that `PERSONAL` templates are private and undeletable by other workspace users including admins.
- **Dependencies**: None.
- **Previously reported**: Yes (Tasks Audit — Personal task template ownership).
- **Current verification status**: `NOT FIXED`.

---

### PHX-019 — `RESTRICTED` project list/detail asymmetry & permanent `createdBy` access
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Projects (`project-access`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/projects/project-access.service.ts`
- **Exact line numbers**: `622-634,724-753`
- **Relevant function or component**: `ProjectAccessService`
- **Root cause**: List and detail queries evaluate `RESTRICTED` visibility rules slightly differently, and `createdBy` confers permanent project access bypassing `ProjectMember` removal.
- **Current behavior**: A user who created a project retains permanent access even if removed from project members, and list vs detail access for `RESTRICTED` projects can diverge.
- **Expected behavior**: Unified predicate between `listProjects` and `getProjectById`, and removing a user from a `RESTRICTED`/`PRIVATE` project must revoke access unless they hold an explicit workspace-wide `ALL` override.
- **Affected roles**: Former project creators whose responsibilities changed, department heads, members.
- **Required conditions**: Project is `RESTRICTED`, or creator is removed from `ProjectMember`.
- **Business impact**: Ex-project owners or transferred managers retain access to restricted projects indefinitely.
- **Security impact**: Stale authorization / inconsistent read isolation.
- **Founder explanation**: Whoever originally created a restricted project keeps access forever even if management later removes them from the project team.
- **Safe local verification procedure**: Create a `RESTRICTED` project as Manager A, remove Manager A from `ProjectMember` as Owner, then request project detail as Manager A.
- **Recommended fix**: Extract a single shared SQL/Prisma visibility predicate used by both list and detail endpoints, and treat `createdBy` purely as initial creator membership inserted at creation (removable thereafter).
- **Regression tests required**: Integration tests for list/detail parity on `RESTRICTED` projects and post-removal revocation for creators.
- **Dependencies**: None.
- **Previously reported**: Yes (Tasks/Projects Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-020 — `duplicateTask` bypasses approval gates & drops subtasks/evidence; non-atomic `CREATION` hold
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Tasks & Approval Engine
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/tasks.service.ts`
- **Exact line numbers**: `1099-1237,5660-5785`
- **Relevant function or component**: `TasksService.createTask`, `TasksService.duplicateTask`
- **Root cause**: `duplicateTask` writes directly to task persistence without routing through `approvalGate.created` or `approvalGate.assign`, and strips subtasks/proof settings; `createTask` performs approval-hold creation without full transactional atomicity.
- **Current behavior**: Users blocked by a mandatory task-creation or task-assignment approval workflow can duplicate an existing task to bypass governance entirely; meanwhile concurrent/failing hold creation can leave un-gated or orphaned tasks.
- **Expected behavior**: Duplicating a task must execute the exact same approval gate pipeline (`CREATION`, `ASSIGNMENT`), optionally preserve/clone checklists and proof rules under policy, and persist hold + task inside one ACID `$transaction`.
- **Affected roles**: Standard employees, project contributors, managers, approvers.
- **Required conditions**: Workspace has `approvalGate.created` or `approvalGate.assign` configured, or user duplicates a proof-mandated task.
- **Business impact**: Complete circumvention of corporate governance and client/manager approval gates.
- **Security impact**: Critical approval workflow bypass.
- **Founder explanation**: If company policy says every new task must be approved by a manager first, an employee can simply click "Duplicate" on an old task to skip manager approval altogether and drop the proof requirements.
- **Safe local verification procedure**: Enable `CREATION` approval gate in a local workspace; call `duplicateTask` as a standard employee and observe immediate live task creation without pending approval.
- **Recommended fix**: Route `duplicateTask` through the canonical creation + approval-gate helper inside `prisma.$transaction`, and preserve mandatory workspace/template proof flags.
- **Regression tests required**: Integration tests verifying `duplicateTask` enters `PENDING_APPROVAL` when `CREATION`/`ASSIGNMENT` gates are active, and atomic rollback on creation-hold failure.
- **Dependencies**: Shares fix window with `PHX-001` and `PHX-021`.
- **Previously reported**: Partially (`AUD-02`/`AUD-08` non-atomic holds); duplicate-bypass new in Phoenix.
- **Current verification status**: `NOT FIXED` (bypass + non-atomic hold remain).

---

### PHX-021 — Assignee can disable mandatory completion proof, GPS verification, and client approval via `updateTask`
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Tasks & Governance
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/tasks/tasks.service.ts`
- **Exact line numbers**: `3620-3669`
- **Relevant function or component**: `TasksService.updateTask`
- **Root cause**: `updateTask` accepts governance fields (`requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, `requiresClientApproval`) alongside routine fields (title, description, status) under general `TASK_UPDATE` without checking governance/manager authority or locking after assignment.
- **Current behavior**: An employee assigned to a field inspection or audited deliverable can send `PATCH /tasks/:id` setting `requiresCompletionProof: false`, `requiresLocationVerification: false`, and `requiresClientApproval: false`, then immediately mark the task `DONE`.
- **Expected behavior**: Only task creator/manager/admin (with dedicated governance permission, or explicit `TASK_GOVERNANCE_UPDATE` / non-assignee manager check) may relax proof, geofence, or client approval requirements; assignees without governance authority must receive `403 Forbidden`.
- **Affected roles**: Assignees (malicious or negligent) vs Project Managers, Client Managers, Operations Heads.
- **Required conditions**: Caller holds `TASK_UPDATE` on the assigned task.
- **Business impact**: Employees can falsify field visits, skip photo/signature proof, and close tasks without client sign-off.
- **Security impact**: Critical business-control & approval bypass.
- **Founder explanation**: A field worker who is required to upload a photo at a customer site and get client sign-off can simply turn those checkboxes off on their own task and mark it finished.
- **Safe local verification procedure**: Create a task with `requiresCompletionProof: true` and `requiresLocationVerification: true` assigned to Employee A; call `PATCH /tasks/:id` as Employee A with those booleans set to `false`, then complete the task.
- **Recommended fix**: Partition `updateTask` DTO fields into operational fields vs governance/compliance fields; reject changes to `requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, `requiresClientApproval`, and geofence settings unless caller is authorized manager/creator and not bypassing self-governance.
- **Regression tests required**: Integration test confirming assignee `403` when attempting to disable proof/location/client-approval fields.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-022 — Client portal `decideApproval` lacks terminal-state lock (replayable decision)
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Client Portal & Approvals (`client-portal`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/client-portal/client-portal.service.ts`
- **Exact line numbers**: `799-839`
- **Relevant function or component**: `ClientPortalService.decideApproval`
- **Root cause**: Decision handler updates approval status without atomic `where: { id, status: 'PENDING' }` conditional guard or terminal-state rejection.
- **Current behavior**: An already-approved or already-rejected client deliverable sign-off can be re-decided or replayed concurrently, emitting duplicate events/notifications or flipping locked client sign-off states.
- **Expected behavior**: Decision must atomically claim `PENDING` -> `APPROVED`/`REJECTED` via `updateMany({ where: { id, status: 'PENDING' } })` (or row-level lock) and return `409 Conflict` on terminal requests.
- **Affected roles**: External clients, project managers, billing/delivery coordinators.
- **Required conditions**: Repeated submission, double-click, or racing request against a decided approval ID.
- **Business impact**: Disputed client sign-offs, duplicate notifications/webhooks, inconsistent invoice triggers.
- **Security impact**: State-machine integrity bypass / replay vulnerability.
- **Founder explanation**: After a client approves or rejects a deliverable, sending the decision button request again can re-trigger or flip an already closed client sign-off.
- **Safe local verification procedure**: Submit two `POST` decisions sequentially or concurrently on a single pending client approval record in local tests.
- **Recommended fix**: Wrap `decideApproval` in `prisma.$transaction`, guard atomically on current status `PENDING` (`updateMany` count === 1), and reject already-decided records with `409 Conflict`.
- **Regression tests required**: Concurrency and replay integration test ensuring only the first client approval succeeds and subsequent calls fail cleanly with `409`.
- **Dependencies**: Aligns with all approval engines (`PHX-020`, `PHX-026`, `PHX-027`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-023 — Checklists allow non-assigned proof submission (`!requiresApproval`) and omit team scope in review queue
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Checklists (`checklists`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/checklists/checklists.service.ts`
- **Exact line numbers**: `1730-1744,2559-2566`
- **Relevant function or component**: `ChecklistsService.submitItemProof`, `ChecklistsService.listReviewQueue`
- **Root cause**: `submitItemProof` skips `assignedUserId === actorId` verification whenever `!item.requiresApproval`; `listReviewQueue` fails to filter items using `teamReportUserSet` when the reviewer has `TEAM` scope.
- **Current behavior**: Unassigned workspace users can submit proof on non-approval checklist items, and `TEAM`-scoped reviewers can inspect checklist review items outside their reporting team.
- **Expected behavior**: Enforce assignee/task-contributor ownership on `submitItemProof` regardless of `requiresApproval`, and restrict `listReviewQueue` strictly to `teamReportUserSet` for `TEAM` scope (or `OWN`/`DEPARTMENT`/`ALL` per scope enum).
- **Affected roles**: Checklist assignees, managers, department heads, team leads.
- **Required conditions**: Item has `requiresApproval: false` (for proof injection) or reviewer holds `TEAM` scope (for review queue leak).
- **Business impact**: Unassigned staff can forge checklist completion proofs; managers see other teams' compliance reviews.
- **Security impact**: Broken object-level authorization & scope leak.
- **Founder explanation**: Any employee can upload proof on someone else's checklist item if manager review isn't turned on, and team managers can see checklist submissions from other teams.
- **Safe local verification procedure**: Call `submitItemProof` as non-assignee Employee B on Employee A's checklist item (`requiresApproval=false`), and query `listReviewQueue` as a `TEAM`-scoped manager.
- **Recommended fix**: Unconditionally verify assignee/project-manager authority in `submitItemProof`, and add `{ submittedById: { in: Array.from(teamReportUserSet) } }` / task-scope filtering to `listReviewQueue`.
- **Regression tests required**: Integration tests for non-assignee proof rejection (both `requiresApproval: true` and `false`) and `TEAM` boundary enforcement in `listReviewQueue`.
- **Dependencies**: Sync with `task-read-policy.helper.ts`.
- **Previously reported**: Yes (Checklist Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

## 4. Verification Status Summary
- Static analysis & source inspection complete across tasks, projects, checklists, time-tracking, and client approvals.
- Backend `tsc` and Jest test re-execution queued in parallel to confirm runtime pass/fail status.

---

# 07 — Attendance and Time Tracking

> **Audit Scope**: Employee check-in/out, breaks, missing punches, late/early rules, overnight shifts, geofencing/QR/selfie verification, attendance corrections/regularization, offline replay, supervisor/crew entry, bulk imports, device integrations, payroll sync, and Web/Mobile UX parity.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-009`, `PHX-028`, `PHX-035`, `PHX-036`, `PHX-038`.

---

## 1. Module Coverage & Architectural Assessment

Attendance spans `backend/src/modules/attendance/`, `backend/src/modules/hr/controllers/attendance-operations.controller.ts`, Prisma models (`AttendanceRecord`, `AttendanceMonthlySummary`, `AttendanceCorrection`, `AttendanceDevice`, etc.), Web panels (`web-frontend/src/components/attendance/operations/`, `web-frontend/src/app/attendance/`), and Mobile (`mobile-frontend/src/features/attendance/`).

Notable positive engineering verified in source:
- **Employee-level Concurrency Locking (`attendance.service.ts:480-540`)**: `runWithEmployeeLock` serializes concurrent punch/state mutations per employee, reducing simultaneous check-in / double-checkout race conditions compared to early versions.
- **Historical Permission Hardening (`attendance-operations.controller.ts:395-460`)**: Critical operational endpoints and expired selfie purges (`AUD-04`) now enforce dedicated attendance permissions and self-approval guards in the backend (documented in Report `03`).

However, **four substantive defects and release blockers remain** across schema precision, broken Web admin export/import auth, offline/native QR blockers on mobile, and time-tracking immutability (`PHX-009`).

---

## 2. Lifecycle & Controls Audit

### 2.1 Check-in / Check-out, Shifts, Missing Punches & Timezone Handling
- Workspace shift policies, grace windows, cross-midnight shift boundaries, and missing-punch state machine logic reside in `AttendanceService` and `AttendanceOperationsController`, backed by per-employee mutex locking (`runWithEmployeeLock`).
- **Floating-Point Payable Units (`PHX-028`, P2)**: `schema.prisma` defines `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, and related HRMS attendance snapshot allowance/day columns as `Float` (`DOUBLE PRECISION`) rather than fixed-precision `Decimal`. Accumulating fractional days (e.g., `0.5`, `0.333...`, shift allowances) across monthly cycles risks binary floating-point rounding drift directly consumed by Payroll runs.
- **Selfie, QR & Geofence Verification (`attendance-verification`, Mobile)**:
  - Backend verification (`attendance.verification`) validates location, QR, and selfie payloads submitted by clients.
  - On **Mobile (`AtmpQrScannerModule.kt:46-55`)**, native Android QR scanning lacks ML Kit / CameraX SDK dependencies (`PROPOSED` blocker under `AGENTS.md`), preventing production native QR attendance scanning (`PHX-036`, P1).
- **Offline Attendance & Replay (`syncEngine.ts`, `attendanceOfflineService.ts`)**:
  - Mobile queues offline attendance actions and passes client timestamps/idempotency keys via `syncEngine`. Server-side validation must reconcile late offline arrivals against shift lock/payroll-finalization windows; while basic idempotency exists in sync pipelines, real device tests (Android/iOS) are completely unverified (`0` device builds verified).
- **Task Time Tracking (`PHX-009`, P1)**: As detailed in Report `06` (`time-tracking.service.ts:655-657,801-832,928-941`), task time entries lack task-scope privacy checks on listing and remain mutable after manager approval.

### 2.2 Web Operations Panels & Broken Downloads
- **Broken Auth Header in Attendance Exports & Templates (`PHX-035`, P1)**:
  - `web-frontend/src/lib/api/client.ts:71-85` stores access tokens strictly in JS memory (`accessToken`) paired with an `HttpOnly` refresh cookie — `localStorage.getItem('token')` is NEVER populated by the current auth client.
  - Yet `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx:51` and `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx:161` build manual `fetch` Authorization headers using `localStorage.getItem('token')`. This sends empty bearer credentials and causes **401 Unauthorized** failures for users exporting adjustment ledger CSVs or downloading import CSV templates.

### 2.3 Mobile Lint & UI Parity
- `mobile-frontend` ESLint currently **FAILS** with `2` errors in Attendance (`PHX-038`):
  - `mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx:66:1` (`import/order`)
  - `mobile-frontend/tests/unit/part9/attendance-security.test.ts:4:1` (`import/order`)
- Mobile Jest `npm test` executed `90` suites passed (`1,383` tests passed), with **`12` suites (`72` tests) skipped**, leaving parts of automated test coverage disabled in CI checks.

---

## 3. Detailed Findings

### PHX-035 — Attendance Adjustment CSV Export & Import Template Download fail with `401` due to empty `localStorage.getItem('token')`
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Attendance Web Operations
- **Affected platform**: Web Frontend
- **Exact file path**: `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx`, `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx`, `web-frontend/src/lib/api/client.ts`
- **Exact line numbers**: `AdjustmentLedgerPanel.tsx:51`; `ImportWizardPanel.tsx:161`; `client.ts:71-85`
- **Relevant function or component**: `AdjustmentLedgerPanel` CSV export handler; `ImportWizardPanel` template download handler
- **Root cause**: The web API client migrated access tokens to an in-memory variable (`accessToken` + HttpOnly refresh cookie), removing tokens from `localStorage`. Two attendance file-download handlers still invoke native `fetch` reading `localStorage.getItem('token')`.
- **Current behavior**: Clicking "Export" on the Attendance Adjustment Ledger or downloading the bulk import template fails authentication (`401 Unauthorized`).
- **Expected behavior**: File downloads must use the central authenticated API client (`apiFetch` / blob helper) with in-memory bearer token injection and automatic refresh-token retry.
- **Affected roles**: HR Managers, Attendance Admins, Payroll Managers, Supervisors performing bulk imports or adjustment exports on Web.
- **Required conditions**: Any logged-in Web session after migration to memory-only tokens.
- **Business impact**: Bulk attendance onboarding/imports and payroll-adjustment CSV exports are broken in the Web UI.
- **Security impact**: None direct (fails closed with `401`), though encourages developers/users to look for insecure workarounds if left broken.
- **Founder explanation**: Two download buttons in the Web Attendance section (CSV export for adjustments and template download for bulk import) look in old browser storage where auth tokens are no longer kept, so every download gets rejected as "Unauthorized".
- **Safe local verification procedure**: Log in on Web locally, navigate to Attendance Operations -> Adjustments or Import Wizard, open browser Network DevTools, and trigger export/template download; inspect outgoing `Authorization` header and `401` status.
- **Recommended fix**: Replace raw `fetch` + `localStorage.getItem('token')` calls in `AdjustmentLedgerPanel.tsx` and `ImportWizardPanel.tsx` with a `downloadAuthenticatedBlob()` helper on `lib/api/client.ts` utilizing `accessToken` + refresh retry.
- **Regression tests required**: Web unit/DOM test verifying authenticated blob downloads read the memory `accessToken` and never reference `localStorage.getItem('token')`; grep check across `web-frontend/src/` for stale `localStorage.getItem('token')` calls.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified in browser runtime.

---

### PHX-028 (Attendance Scope) — `Float` precision columns for `payableUnits` and allowance/day totals
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Attendance & Payroll Schema (`schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, plus 14 HRMS attendance snapshot/leave/retro `Float` columns (total `16` `Float` columns audited)
- **Relevant function or component**: `AttendanceRecord`, `AttendanceMonthlySummary` models
- **Root cause**: Fractional unit counts (`payableUnits`, shift allowance amounts, day deltas) were modeled as IEEE-754 `Float` (`DOUBLE PRECISION`) instead of `Decimal` (`NUMERIC`).
- **Current behavior**: Repeated additions/subtractions of fractional shift credits or half-days introduce precision rounding drift (`0.1 + 0.2 !== 0.3`) before feeding `payroll-calculator.ts`.
- **Expected behavior**: Store monetary and payroll-input day units as fixed-scale `Decimal` (`@db.Decimal(10, 4)` or `@db.Decimal(12, 2)`) and sum via `Prisma.Decimal`.
- **Affected roles**: Employees, Payroll Managers, Finance.
- **Required conditions**: Accumulation of half-days, fractional shift weights, or monetary attendance allowances across pay periods.
- **Business impact**: Subtle 1-cent / fractional-day discrepancies in monthly payroll and payslips.
- **Security impact**: Financial calculation integrity defect.
- **Founder explanation**: Attendance day counts and shift allowances are stored using an approximate decimal format (`Float`) instead of exact accounting decimals, causing small rounding errors when added up for payroll.
- **Safe local verification procedure**: Inspect `schema.prisma` column types for `payableUnits` and `*AllowanceAmount`; sum repeating decimal shift fractions in unit tests.
- **Recommended fix**: Plan a non-destructive Prisma migration casting those 16 `Float` columns to `Decimal` (`USING col::numeric(...)`) preserving all live data per `AGENTS.md` §4.
- **Regression tests required**: Unit & integration test validating exact arithmetic across 31-day attendance aggregation into payroll gross calculation.
- **Dependencies**: Coordinates with HRMS Payroll (`PHX-028`).
- **Previously reported**: Yes (Attendance / HRMS Audit).
- **Current verification status**: `NOT FIXED`.

---

### Linked Cross-Module Findings in Attendance
- **PHX-009 (P1)**: `time-tracking.service.ts:655-657,801-832,928-941` — Task time entry read-scope leak and post-approval mutability.
- **PHX-036 (P1)**: `mobile-frontend` — `AtmpQrScannerModule.kt:46-55` lacks ML Kit / CameraX SDK (`PROPOSED`), blocking native QR punch verification; zero physical device builds verified for offline/background punch replay.
- **PHX-038 (P2)**: `mobile-frontend` — 2 ESLint errors in Attendance screen/test files (`AttendanceHomeScreen.tsx:66:1`, `attendance-security.test.ts:4:1`).

---

## 4. Verification Status Summary
- Mobile Attendance unit suites pass (`attendance-governance.test.ts`, `attendance-security.test.ts`, `offline-sync-lifecycle.test.ts`, `timer-verification-i18n.test.ts`, `timerReconciliation.test.ts`), though ESLint fails on 2 `import/order` errors in Attendance files and `12` total mobile Jest suites (`72` tests) were skipped.
- Backend Prisma schema validated cleanly (`npx prisma validate` exit `0`); backend `tsc`/Jest runs executing separately.

---

# 08 — HRMS, Payroll and Employee Self-Service

> **Audit Scope**: Employee profiles & directory (`hrms-employees`, `hr/employees`), Onboarding & Offboarding (`hrms-offboarding`), Recruitment & Public Careers (`hrms-recruitment`), Leave & Holiday policies (`hrms-leave`), Payroll Runs, Calculator, Retro & Reversals (`hrms-payroll-runs`, `payroll-calculator.ts`), Expenses & Benefits (`hrms-expenses-benefits`), Performance (`hrms-performance`), and Employee Self-Service (`my-workplace.service.ts`, `hrms-self-service`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`, `PHX-028`, `PHX-033`.

---

## 1. Module Coverage & Architectural Assessment

HRMS and Payroll represent one of the largest and highest-risk domains in Intellix.Bot, storing PII (salaries, bank/tax records, disciplinary/exit notes, employee documents) and computing payroll obligations.

Strengths verified in code:
- **Core Pay Math (`backend/src/modules/hrms/domain/payroll-calculator.ts`)**: Uses `Prisma.Decimal` for statutory/earnings/deduction arithmetic rather than JS IEEE-754 floats.
- **Employee Self-Service (`my-workplace.service.ts:1350-1430,1488-1560`)**: `listMyPayslips`, `getMyPayslipDetail`, `createMyExpenseClaim`, and asset endpoints bind queries tightly to the authenticated caller's membership/employee record rather than accepting arbitrary `employeeId` params in self-service lookups.
- **Payroll Run Finalization & Publishing (`hrms-payroll-runs.service.ts:1941-2135,2775-2834`)**: Separates prepare/finalize/publish steps at the controller surface and enforces published states for employee payslip visibility.

Despite these strengths, **critical P0/P1 defects make Enterprise HRMS & Payroll UNSAFE for production launch**:
1. **Payslip Unique-Constraint Crash (`PHX-024`, P0)** breaks off-cycle, corrected, and post-reversal payroll runs in the same pay period.
2. **Maker-Checker / Separation-of-Duties (SoD) Bypass (`PHX-025`, P0)** allows a single actor with `HRMS_PAYROLL_PREPARE` to decide/reverse retro adjustments and unilaterally finalize reversal payroll runs.
3. **Approval Bypass & Swallowed Governance Failures (`PHX-026`, P0)** in Expenses, Benefits, and Performance flows (`AUD-03`/`05`/`06` still unfixed or partially bypassed).
4. **Recruitment, Offboarding & Public Careers Gaps (`PHX-027`, P1)** plus **Missing Scope Filter on HR Employee Documents (`PHX-005`, P1)**.
5. **Cascade Deletion on Payroll/Audit Records (`PHX-033`, P1)** and **`Float` Precision Columns (`PHX-028`, P2)**.

Note on Statutory Compliance: **Statutory/jurisdictional payroll compliance cannot be certified** in this audit because country/state-specific tax, PF/ESI/social-security, and labor-law rulebooks have not been supplied or benchmarked against certified external specifications.

---

## 2. Detailed Findings

### PHX-024 — Payslip number collision (`P2002`) crashes second, off-cycle, or post-reversal payroll runs in the same month
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Payroll (`hrms-payroll-runs`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`, `backend/prisma/schema.prisma`
- **Exact line numbers**: `hrms-payroll-runs.service.ts:2032`; `schema.prisma` (`HrmsPayslip @@unique([workspaceId, payslipNumber])`)
- **Relevant function or component**: `HrmsPayrollRunsService.finalizeRun`
- **Root cause**: `finalizeRun` formats payslip numbers as `` `PS-${periodKey}-${employeeCode}` `` without incorporating `runNumber`, `run.id` suffix, or sequence counter, even though `schema.prisma` enforces `@@unique([workspaceId, payslipNumber])`.
- **Current behavior**: Any organization running a second payroll run in the same period (bonus/off-cycle run, split contractor/full-time runs, or replacement run after reversing a mistaken run) crashes `finalizeRun` with Prisma `P2002` unique constraint violation.
- **Expected behavior**: `payslipNumber` must uniquely incorporate the run sequence (e.g., `PS-${periodKey}-R${run.runNumber}-${employeeCode}`) or a monotonic sequence per `(workspaceId, periodKey, employeeCode)`.
- **Affected roles**: Payroll Managers, HR Admins, Finance, Employees awaiting off-cycle/corrected payslips.
- **Required conditions**: Finalizing more than one payroll run containing the same employee in a single `periodKey` (month/cycle).
- **Business impact**: Payroll runs fail completely after correction/reversal or bonus runs, halting employee salary disbursement and payslip issuance.
- **Security impact**: Availability / financial workflow Denial of Service.
- **Founder explanation**: If HR makes a mistake in May's payroll, reverses it, and tries to run May's payroll again (or runs a mid-month bonus run), the system crashes because it tries to reuse the exact same payslip receipt number (`PS-YYYYMM-EMP01`).
- **Safe local verification procedure**: In local integration tests, finalize payroll Run #1 for Period P, execute a second run or reverse + create Run #2 for the same employee in Period P, and call `finalizeRun`; observe `P2002` unique constraint failure on `payslipNumber`.
- **Recommended fix**: Include run identifier (`runNumber` or short deterministic sequence) in `payslipNumber` generation inside `finalizeRun`, and guard against silent reuse of retired numbers from reversed runs.
- **Regression tests required**: Integration test finalizing two payroll runs (regular + off-cycle, and reversed + corrected re-run) for the same employee and period without collision.
- **Dependencies**: Coordinate with `PHX-025` (`reverseRun`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-025 — Maker-checker SoD bypass on retro payroll adjustments and single-actor auto-finalized reversals
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Payroll (`hrms-payroll-runs`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`
- **Exact line numbers**: `2421-2466,2524-2591,2612-2705`
- **Relevant function or component**: `decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun`
- **Root cause**:
  1. `decideRetroAdjustment` and `reverseRetroAdjustment` validate against `HRMS_PAYROLL_PREPARE` permissions rather than requiring distinct approval authority (`HRMS_PAYROLL_APPROVE`/`FINALIZE`) and fail to block `createdById === actorId` self-approval.
  2. `reverseRun` immediately transitions/auto-finalizes a full payroll reversal under a single actor without two-person maker-checker authorization.
- **Current behavior**: A payroll preparer can create a retroactive pay increase for themselves (or a confederate), approve it themselves, or unilaterally finalize a payroll reversal without independent checker sign-off.
- **Expected behavior**: Enforce strict separation of duties (`actorUserId !== record.createdById` and `actorUserId !== targetEmployee.userId`), require dedicated approval permission on retro decisions and reversals, and use atomic conditional updates (`PENDING` -> `APPROVED`/`REJECTED`).
- **Affected roles**: Payroll Preparers vs Payroll Approvers, Company Owners, Finance Auditors.
- **Required conditions**: User holds `HRMS_PAYROLL_PREPARE` (or payroll reverse permission).
- **Business impact**: Direct insider payroll fraud (unauthorized retro salary adjustments) and unapproved reversal of settled company payroll runs.
- **Security impact**: Critical maker-checker & privilege control bypass.
- **Founder explanation**: One payroll staff member can add a backdated bonus/pay adjustment and approve it themselves without a second manager's check, or single-handedly reverse an already finalized payroll run.
- **Safe local verification procedure**: In local tests, create a retro adjustment as User P (`HRMS_PAYROLL_PREPARE` only), then call `decideRetroAdjustment` as User P; observe successful approval.
- **Recommended fix**: Require `HRMS_PAYROLL_APPROVE` / governance permission for `decideRetroAdjustment`, `reverseRetroAdjustment`, and `reverseRun` approval; prohibit `creator === approver` and `subjectEmployee === approver`; route through centralized maker-checker / `decideLinkedApproval`.
- **Regression tests required**: Integration tests asserting `403` when preparer attempts self-approval of retro adjustments or single-actor finalization of reversals.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-026 — Expenses, Benefits, and Performance bypass `decideLinkedApproval`, swallow approval errors, and permit decision races
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Expenses, Benefits & Performance
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts`, `backend/src/modules/hrms/services/hrms-performance.service.ts`
- **Exact line numbers**: `hrms-expenses-benefits.service.ts:348-440,606-738`; `hrms-performance.service.ts:664-682`
- **Relevant function or component**: Expense claim / benefit approval & submission handlers; Performance cycle/review actions
- **Root cause**: Continuation of historical issues `AUD-03`, `AUD-05`, and `AUD-06`:
  - Handlers mutate domain records directly instead of calling unified `decideLinkedApproval`, breaking central workflow guarantees and maker-checker checks.
  - Errors from approval workflow submission (`submit`) are caught/swallowed or handled non-atomically, allowing claims/requests to advance when workflow governance fails.
  - Concurrent expense/benefit approvals lack atomic `PENDING` conditional updates, creating double-approval and double-reimbursement payout risks.
- **Current behavior**: Expense reimbursements, benefits enrollment decisions, and performance workflows can bypass multi-level approval chains, silently fail governance sync, or race on simultaneous approvals.
- **Expected behavior**: Every governed HRMS action must route exclusively through transactional `decideLinkedApproval` / atomic workflow registration (`PENDING` guard, maker-checker check, zero swallowed errors).
- **Affected roles**: Employees, Line Managers, HR Managers, Finance Reviewers.
- **Required conditions**: Active approval policy or two simultaneous approval requests.
- **Business impact**: Unauthorized financial reimbursements, duplicate payouts, and unapproved HR ratings/benefits.
- **Security impact**: Critical approval bypass & financial double-spend race.
- **Founder explanation**: When employees submit expenses or benefits claims, errors in the approval engine can be silently ignored or two managers clicking Approve together can double-approve the same payout.
- **Safe local verification procedure**: Simulate failing approval engine or send two concurrent approve calls on a single pending expense claim in local integration tests.
- **Recommended fix**: Remove direct status-flip paths; mandate atomic `$transaction` around `submitLinkedApproval` (no catch-and-continue) and `decideLinkedApproval` with `updateMany` `PENDING` lock + SoD validation.
- **Regression tests required**: Integration & concurrency tests for expense claims, benefit approvals, and performance sign-offs verifying atomic failure propagation and single-winner locking.
- **Dependencies**: Historical `AUD-03`, `AUD-05`, `AUD-06`.
- **Previously reported**: Yes (`AUD-03`, `AUD-05`, `AUD-06` in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

### PHX-005 — HR Employee Document upload and deletion omit team/department visibility scope check
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: HR Employees (`hr/services/employees.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hr/services/employees.service.ts`
- **Exact line numbers**: `513-539,565-588`
- **Relevant function or component**: `EmployeesService.uploadEmployeeDocument`, `EmployeesService.deleteEmployeeDocument`
- **Root cause**: Both methods check workspace membership of `employeeId` without applying `getVisibleEmployeeIdsForScope` for scoped HR/Manager actors (`TEAM`, `DEPARTMENT`, `OWN`).
- **Current behavior**: A scoped manager (e.g., Department Head or Team Manager with document permissions restricted to their team) who knows an employee's ID from another department can upload or delete that outside employee's confidential HR documents.
- **Expected behavior**: Invoke `getVisibleEmployeeIdsForScope` (matching read/directory endpoints) and reject out-of-scope target employees with `403 Forbidden`.
- **Affected roles**: Department Heads, Reporting Managers, Scoped HR Executives vs All Company Employees.
- **Required conditions**: Actor has employee-document upload/delete permission at `TEAM` or `DEPARTMENT` scope and supplies an out-of-scope `employeeId`.
- **Business impact**: Unauthorized tampering with or destruction of contracts, ID proofs, and compliance documents belonging to staff in other departments.
- **Security impact**: Vertical/horizontal scope escalation inside the tenant.
- **Founder explanation**: A manager allowed to upload or remove documents only for their own team can delete or replace passport/contract files for employees in completely different departments if they pass that employee's ID.
- **Safe local verification procedure**: Authenticate as Department A Head with `TEAM`/`DEPARTMENT` scope; invoke document upload or delete targeting Employee B in Department B.
- **Recommended fix**: Call `assertEmployeeInActorScope(workspaceId, actor, targetEmployeeId)` using `getVisibleEmployeeIdsForScope` at the start of `uploadEmployeeDocument` and `deleteEmployeeDocument`.
- **Regression tests required**: Integration tests verifying `403` for cross-department/cross-team document upload and delete under scoped roles.
- **Dependencies**: None.
- **Previously reported**: Yes (HRMS / RBAC Scope Audit).
- **Current verification status**: `PARTIALLY FIXED` (read paths hardened; doc write paths missed).

---

### PHX-027 — Recruitment & Offboarding bypass self-approval/scope/approval-engine; Public Careers exposes non-active workspaces
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Recruitment & Offboarding
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-recruitment.service.ts`, `backend/src/modules/hrms/services/hrms-offboarding.service.ts`
- **Exact line numbers**: `hrms-recruitment.service.ts:247-273,918-957,1172-1228`; `hrms-offboarding.service.ts:223-282`
- **Relevant function or component**: `decideRequisition`, `actOnOffer`, `getPublicCareersPortal`, `submitPublicApplication`, `decideExit`
- **Root cause**:
  1. `decideRequisition`, `actOnOffer`, and `decideExit` lack self-approval prohibition (`creator !== approver`), omit strict state-transition guards, bypass `decideLinkedApproval`, and (`decideExit`) lack reporting/HR exit scope enforcement.
  2. `getPublicCareersPortal` and `submitPublicApplication` look up workspace by slug without filtering `status === 'ACTIVE'`, permitting suspended or archived tenant portals to remain publicly readable/submittable.
- **Current behavior**: Suspended organizations retain live public job portals accepting candidate PII; requisitions, offers, and offboarding exits can be self-approved or decided outside valid state transitions.
- **Expected behavior**: Gate public careers endpoints on `workspace.status === 'ACTIVE'`; enforce state machine transitions, maker-checker prohibition, and `decideLinkedApproval` on recruitment & exit decisions.
- **Affected roles**: Recruiters, Hiring Managers, Candidates (public PII), HR Admins.
- **Required conditions**: Suspended workspace retaining published jobs, or hiring/HR user acting on requisition/offer/exit.
- **Business impact**: Unauthorized hiring offers, unapproved staff exits/settlements, and candidate PII collection into suspended tenant accounts.
- **Security impact**: Approval bypass, scope bypass, and improper suspended-tenant exposure.
- **Founder explanation**: Job requisitions, offer letters, and employee exits can be self-approved out of order, and companies whose accounts were suspended still show an active public careers page collecting applicant resumes.
- **Safe local verification procedure**: Suspend a synthetic workspace in local tests and `GET /careers/:slug` / `POST` application; also call `decideRequisition` as the requisition creator.
- **Recommended fix**: Add `status: 'ACTIVE'` to workspace query in `getPublicCareersPortal` and `submitPublicApplication`; route requisition/offer/exit decisions through atomic state guards + maker-checker + `decideLinkedApproval`.
- **Regression tests required**: Integration tests for suspended-workspace public careers 404, valid transition enforcement, and SoD rejection on requisitions/offers/exits.
- **Dependencies**: Coordinate with `PHX-026`.
- **Previously reported**: Yes (HRMS Deep Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### Linked Cross-Module Findings in HRMS & Payroll
- **PHX-028 (P2)**: `schema.prisma` `Float` columns in `HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsLeaveLedger`, `HrmsPayrollRetroAdjustment` introduce floating-point drift in leave balances, shift allowances, and retro payable days.
- **PHX-033 (P1)**: `schema.prisma` `onDelete: Cascade` on `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, and `HrmsAuditLog` creates catastrophic financial/audit loss risk if an `Employee` or `Workspace` record is hard-deleted instead of soft-deactivated.

---

## 3. Verification Status Summary
- `payroll-calculator.ts` and `my-workplace.service.ts` exhibit sound foundational patterns (`Prisma.Decimal` math, strict session-user binding).
- Static findings `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027` are confirmed in source; backend runtime tests executing separately.

---

# 09 — Location Intelligence and Field Workforce

> **Audit Scope**: Live location tracking, background tracking, consent & policy enforcement, retention/purging, geofencing, saved places & field tasks, GPS quota management, map usage, offline location caching, and React Native native Android/iOS readiness.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-011`, `PHX-028` (Retention edge case), `PHX-036`.

---

## 1. Module Coverage & Architectural Assessment

Location Intelligence spans `backend/src/modules/location-intelligence/` (including `tracking-policy.service.ts`, `location-retention.service.ts`, `location-google.service.ts`), field-task geofence controls (`tasks.service.ts`), Web map panels, and Mobile native/offline modules (`AtmpLocationService.kt`, `AtmpPlatformModules.swift`, `withAtmpNative.js`, `AndroidManifest.xml`, `locationOfflineService.ts`).

Verified strengths in source:
- **Consent & Policy Guard (`tracking-policy.service.ts:1-268`)**: Evaluates workspace tracking enablement, working-hour/duty constraints, and employee tracking consent before storing or authorizing active location streams.
- **Android Native Background Service Scaffolding (`withAtmpNative.js`, `AndroidManifest.xml`, `AtmpLocationService.kt:1-100`)**: Properly declares Android foreground/background location permissions and includes a dedicated `AtmpLocationService.kt` foreground service implementation in native Android source.

Critical limitations and confirmed issues:
1. **Cross-Tenant Google Maps Quota Exhaustion (`PHX-011`, P2)** — a global unpartitioned quota counter lets one noisy workspace exhaust geocoding/maps quota for every company on the platform.
2. **Orphaned `LocationPoint` Retention Blind Spot (`PHX-028`, P2)** — retention cleanup queries `LocationTrackerState` workspaces, potentially leaving historical `LocationPoint` rows unpurged if tracker-state rows were removed or orphaned.
3. **Unverified Native Background Tracking on Real Devices (`PHX-036`, P1)** — iOS/Android physical device builds, Play Store / App Store background-location permission justification flows, battery-optimization exemptions, and offline replay accuracy remain completely **unverified on real hardware**.
4. **Field-Task Location Verification Bypass (`PHX-021`, P0)** — assignees can turn off `requiresLocationVerification` directly via `updateTask` (`tasks.service.ts:3620-3669`), bypassing field geofence checks before closing tasks.

---

## 2. Detailed Findings

### PHX-011 — Global cross-tenant Google Maps API quota counter causes noisy-neighbor DoS
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Location Intelligence (`location-google.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/location-intelligence/services/location-google.service.ts`
- **Exact line numbers**: `157-163`
- **Relevant function or component**: `LocationGoogleService` rate/quota check
- **Root cause**: The external Google Places/Geocoding/Routes daily/interval quota key is global across the platform rather than segmented per `workspaceId` (with an additional upstream circuit breaker/cap).
- **Current behavior**: A single tenant running bulk imports, scripted map lookups, or buggy mobile loops consumes the shared platform Google API quota budget, causing Google lookups to fail for all unrelated customer organizations.
- **Expected behavior**: Enforce per-workspace fair-share quotas (`location:google:${workspaceId}:...`) tied to plan tier alongside an overall platform protective cap.
- **Affected roles**: All tenants using saved places, reverse geocoding, or route calculation.
- **Required conditions**: One organization hits high Google API request volume.
- **Business impact**: Platform-wide map/geocoding outage triggered by one customer, plus risk of unexpected Google Cloud API billing spikes if global ceiling is raised without per-tenant caps.
- **Security impact**: Cross-tenant resource exhaustion / noisy-neighbor Denial of Service.
- **Founder explanation**: All customer companies share one single Google Maps usage counter. If one busy company triggers lots of address lookups, maps and address features stop working for every other company.
- **Safe local verification procedure**: Call Google location lookup endpoints in Tenant A up to the configured threshold, then issue a lookup in Tenant B in local tests.
- **Recommended fix**: Key quota buckets by `workspaceId` (enforcing tier limits) while keeping a separate protective platform-wide alert threshold.
- **Regression tests required**: Unit/integration test verifying Tenant A hitting its Google quota does not reject Tenant B requests.
- **Dependencies**: Aligns with billing/usage limits.
- **Previously reported**: Yes (Location Intelligence Audit).
- **Current verification status**: `NOT FIXED`.

---

### PHX-028 (Location Scope) — Retention purge discovers tenants via `LocationTrackerState`, missing orphaned workspace `LocationPoint` rows
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Location Intelligence (`location-retention.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/location-intelligence/services/location-retention.service.ts`
- **Exact line numbers**: `69` (and discovery routine `1-100`)
- **Relevant function or component**: `LocationRetentionService` scheduled purge routine
- **Root cause**: Workspace candidate selection queries `LocationTrackerState` records instead of distinct workspaces configured with location settings or containing aged `LocationPoint` records.
- **Current behavior**: If a workspace disables tracking and clears/removes `LocationTrackerState` rows (or never initializes state rows after manual import/legacy migration), historical GPS trails in `LocationPoint` are never purged by the retention job.
- **Expected behavior**: Discover target retention partitions across all workspaces holding `LocationPoint` records older than workspace retention policy (or global default max retention window), cleaning orphans systematically in batches.
- **Affected roles**: Offboarded employees, tenants relying on automated privacy retention guarantees.
- **Required conditions**: Historical `LocationPoint` rows exist for a workspace lacking `LocationTrackerState` rows.
- **Business impact**: Unintended indefinite retention of sensitive employee GPS history violating privacy commitments and bloating storage tables.
- **Security impact**: Privacy/compliance data retention failure.
- **Founder explanation**: The nightly job that automatically deletes old GPS coordinates checks only active tracker records, so old location history for disabled or former trackers can stay saved forever.
- **Safe local verification procedure**: Seed aged `LocationPoint` rows without corresponding `LocationTrackerState` rows for a synthetic workspace; execute retention batch and verify remaining row count.
- **Recommended fix**: Query distinct `workspaceId`s from `Workspace` / workspace location policy (or bounded cursor over aged `LocationPoint` partitions) rather than solely `LocationTrackerState`.
- **Regression tests required**: Integration test verifying expired `LocationPoint` cleanup when `LocationTrackerState` is absent.
- **Dependencies**: Ensure composite index on `LocationPoint(workspaceId, recordedAt)` (`PHX-033`) so batch deletes remain performant.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### Linked Native & Field-Task Findings
- **PHX-021 (P0)**: Field-task GPS verification (`requiresLocationVerification`) can be turned off directly by the field assignee via `TasksService.updateTask` (`tasks.service.ts:3620-3669`).
- **PHX-036 (P1)**: Mobile offline & background GPS (`AtmpLocationService.kt`, `AtmpPlatformModules.swift`, `locationOfflineService.ts`) compiles/parses statically (`swiftc -parse` pass, `node -c` pass), but **has zero native Android/iOS build or field device test verification** for OS-level background killing, iOS Significant Location / Always-permission prompts, and offline queue reconciliation.

---

## 3. Verification Status Summary
- `tracking-policy.service.ts` and `location-google.service.ts` inspected completely; `location-retention.service.ts` lines `1-100` inspected; native Kotlin/Swift plugins inspected.
- Mobile Jest unit tests (`task-location.test.ts`, `tracking-engine.test.ts`) pass inside mocked JS Jest runtime; physical native background tracking status remains **Unverified on device**.

---

# 10 — AI Assistant and Voice Processing

> **Audit Scope**: AI Assistant (`intellix`, `ai-engine`), AI task creation (`ai-task-creator`), AI credit/wallet ledger & nano-dollar billing (`ai-credits`, `ai-billing`, `platform-ai-control`), platform AI controls (`platform-ai`), voice transcription/processing flows, prompt-injection exposure, and authorization enforcement on AI-invoked mutations.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-006`, `PHX-021`, `PHX-031`, `PHX-033`.

---

## 1. Module Coverage & Architectural Assessment

Intellix.Bot's AI stack resides across `backend/src/modules/intellix/`, `ai-engine`, `ai-task-creator`, `ai-credits`, `ai-billing`, `platform-ai`, and `platform-ai-control`, with Web/Mobile voice & AI composers on the clients (`mobile-frontend/src/features/` voice capabilities, `web-frontend` AI panels).

Inspected components:
- `backend/src/modules/intellix/intellix.service.ts` (`1-100`)
- `backend/src/modules/ai-engine/ai-engine.service.ts` (`185-280,550-655,974-1075,1165-1265`)
- `backend/src/modules/ai-task-creator/ai-task-creator.service.ts` (`1-100,240-325,513-620,660-860`)
- `backend/src/modules/ai-credits/ai-credits.service.ts` (`265-360`)
- `backend/src/modules/ai-billing/ai-billing.service.ts` (`:813`)
- `backend/src/modules/platform-ai/platform-ai.controller.ts` (`1-45`) and `platform-ai-control.controller.ts` (`:399`)

Positive engineering verified:
- AI task execution delegates into domain services (`TasksService`), ensuring AI does not execute raw unguarded Prisma writes for task creation.
- Centralized AI credits ledger (`ai-credits.service.ts`) and platform AI control gates (`PlatformAdminGuard`) exist for credit tracking and model administration.

Critical & Moderate risks discovered:
1. **Inherited Domain Governance Bypass & Relation ID Risks**: Because AI task creation funnels through `TasksService`, it inherits `PHX-006` (unvalidated relation FKs on task payloads) and `PHX-021` (if AI-generated task updates alter evidence rules).
2. **Floating-Point Conversion in AI Nano-Dollar Billing (`PHX-031`, P2)**: Precision conversion via `::float8` SQL cast (`ai-billing.service.ts:813`) and `Math.round(dto.amountUsd * 1e9)` (`platform-ai-control.controller.ts:399`).
3. **Audit & Ledger Data Loss on Cascade Delete (`PHX-033`, P1)**: `AiCreditEntry` carries `onDelete: Cascade` from `Workspace` / `Employee` in `schema.prisma`, risking financial credit history loss on hard deletes.
4. **External Provider Keys & Default `NODE_ENV` Degradation (`PHX-018`, P1)**: `secret-box.service.ts:11-16` falls back to dev encryption/defaults if `NODE_ENV` defaults to `development` when unset.

---

## 2. Detailed Findings

### PHX-031 (AI Billing Scope) — Float conversions (`::float8` & `amountUsd * 1e9`) in AI billing calculations
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: AI Billing & Platform AI Control
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/src/modules/ai-billing/ai-billing.service.ts`, `backend/src/modules/platform-ai/platform-ai-control.controller.ts`
- **Exact line numbers**: `ai-billing.service.ts:813`; `platform-ai-control.controller.ts:399`
- **Relevant function or component**: `AiBillingService` usage/rate SQL expression; `PlatformAiControlController` credit/price USD-to-nanodollar conversion
- **Root cause**: Despite storing AI sub-cent values as nano-dollars (`BigInt`), intermediate conversions evaluate `::float8` in SQL and JavaScript IEEE-754 floating-point multiplication (`Math.round(dto.amountUsd * 1e9)`).
- **Current behavior**: Conversion of decimal USD figures or high-volume token rates passes through binary floating point (`float8`/`number`), allowing fractional rounding drift across high-frequency AI metering.
- **Expected behavior**: Parse USD string/Decimal inputs via exact fixed-point string parsing or `Prisma.Decimal` (scaling by `10^9` in `Decimal` / `NUMERIC` before converting to `BigInt`), and cast via PostgreSQL `NUMERIC`, never `float8`.
- **Affected roles**: Platform Admins, Billing Finance, Customers consuming high-volume AI/Voice credits.
- **Required conditions**: Repeated micro-transactions (e.g., per-token/per-second voice metering) or admin pricing/top-up adjustments.
- **Business impact**: Micro-drift in AI credit accounting and reconciliation discrepancies against AI provider invoices.
- **Security impact**: Financial accounting integrity gap.
- **Founder explanation**: AI usage fees are converted using approximate decimal math (`float8` and normal JavaScript multiplication) instead of exact financial decimals, causing small cumulative rounding differences over thousands of AI calls.
- **Safe local verification procedure**: Submit fractional USD amounts (e.g., `19.995` or high-multiplier micro token rates) in local unit tests for both nano conversion helpers and inspect exact `BigInt` results vs `Decimal` expected values.
- **Recommended fix**: Replace `Math.round(dto.amountUsd * 1e9)` with `new Prisma.Decimal(dto.amountUsd).mul('1000000000').toFixed(0)` -> `BigInt(...)` and replace SQL `::float8` with `::numeric`.
- **Regression tests required**: Unit tests asserting exact `BigInt` nanodollar conversions across tricky decimal strings (`0.01`, `19.99`, `0.000001`).
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### AI Security & Governance Observations
- **Voice Transcription & Payload Handling**: Mobile voice-capabilities tests (`tests/unit/tasks/voice-capabilities.test.ts`) validate client schema contracts, while backend `AiEngineService` / `AiTaskCreatorService` manage provider calls and structured extraction. Live audio transcription latency, large audio payload rejections, and provider outage fallback behavior require dedicated synthetic load/chaos testing in staging.
- **Throttle Exhaustion Risk (`PHX-012`, P0)**: Because the global NestJS `@nestjs/throttler` TTL (`app.config.ts:17`, `env.validation.ts:60`, `.env.example:18`) defaults to `60` milliseconds instead of `60` seconds (`60000` ms), expensive AI chat/voice/task endpoints are functionally unthrottled per-minute, exposing the platform to sudden upstream LLM/Whisper token cost spikes under abuse or client retry storms.
- **Prompt Injection Surface**: Unvalidated external task/email/WhatsApp descriptions summarized by AI must treat extracted instructions purely as structured text and preserve server RBAC/approval checks; while backend AI task creation invokes domain services, fixing `PHX-006`, `PHX-020`, `PHX-021`, and `PHX-012` is mandatory to keep AI execution strictly inside enterprise guardrails.

---

## 3. Verification Status Summary
- Static inspection complete on `intellix`, `ai-engine`, `ai-task-creator`, `ai-credits`, `ai-billing`, and `platform-ai`.
- `PHX-012` (60 ms throttle TTL) severely amplifies financial cost exposure on AI endpoints.
- Mobile AI/Voice contract unit suites pass in mocked Jest runtime; backend `tsc`/Jest executing separately.

---

# 11 — WhatsApp Integration

> **Audit Scope**: WhatsApp inbound webhooks, Cloud API integration, user identity & workspace resolution, phone-number normalization, assistant conversation state & policy enforcement, task/attendance/approval actions via WhatsApp, STOP/START opt-out handling, notification webhooks, and external provider contract boundaries.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-029`, `PHX-031`.

---

## 1. Module Coverage & Architectural Assessment

WhatsApp Business integration spans multiple services:
- `backend/src/modules/whatsapp/whatsapp-inbound.service.ts` (`150-255`)
- `backend/src/modules/whatsapp/whatsapp-identity.service.ts` (`1-161`)
- `backend/src/modules/whatsapp/whatsapp-assistant-policy.service.ts` (`140-345`)
- `backend/src/modules/whatsapp/whatsapp-assistant-conversation.service.ts` (`133-240`)
- `backend/src/modules/whatsapp/whatsapp-assistant-drafting.service.ts` (`855-955,980-1185`)
- `backend/src/modules/whatsapp/whatsapp-cloud.service.ts` (`692-795`)
- `backend/src/modules/notifications/notification-webhook.service.ts` (`50-155`)

Observed architectural strengths:
- **`WhatsappIdentityService` (`whatsapp-identity.service.ts:1-161`)** normalizes E.164 phone numbers consistently (`:44-48`) when mapping authenticated inbound users and supports multi-workspace selection boundaries via `WhatsappAssistantPolicyService` and `WhatsappAssistantConversationService`.
- Drafting & action confirmation safeguards exist inside `WhatsappAssistantDraftingService`.

Key defects and architectural fragmentation found:
1. **10-Digit Suffix Phone Matching Collision in STOP/START Opt-Out (`PHX-029`, P1)** — `whatsapp-cloud.service.ts:776-778` bypasses normalized full E.164 lookup and matches users via `endsWith: from.slice(-10)`.
2. **Fragmented WhatsApp Webhook Entrypoints (`PHX-029`, P1)** — inbound Meta/WhatsApp webhooks and status callbacks are split across **3 distinct controllers / 4 paths** (`WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`), increasing signature-validation drift and replay-deduplication maintenance risk.
3. **Unthrottled Webhook & Conversational Flooding (`PHX-012`, P0)** due to the global 60 ms throttle TTL bug.

---

## 2. Detailed Findings

### PHX-029 — WhatsApp STOP/START opt-out uses `endsWith: slice(-10)` collision matching + fragmented multi-controller webhook entrypoints
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: WhatsApp Cloud & Inbound Webhooks
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/whatsapp/whatsapp-cloud.service.ts`, `backend/src/modules/whatsapp/whatsapp-identity.service.ts` (plus split controllers `WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`)
- **Exact line numbers**: `whatsapp-cloud.service.ts:776-778` (vs canonical normalization in `whatsapp-identity.service.ts:44-48`)
- **Relevant function or component**: `WhatsappCloudService.applyInbound`
- **Root cause**: While `WhatsappIdentityService` normalizes full international E.164 numbers (`+countryCode...`), `WhatsappCloudService.applyInbound` handles STOP/START opt-out messages by querying `endsWith: from.slice(-10)`. Additionally, inbound WhatsApp webhook/callback routes are split across three separate controllers (`WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`).
- **Current behavior**:
  1. Two international users whose national 10-digit subscriber suffixes collide across different country codes (e.g., `+1 9876543210` vs `+91 9876543210`, or shorter national plans) can inadvertently opt another user in/out of WhatsApp notifications when texting `STOP`/`START`.
  2. Webhook verification, deduplication, and payload parsing are duplicated across fragmented controllers.
- **Expected behavior**: Route STOP/START user resolution through the exact same normalized full-E.164 resolver (`WhatsappIdentityService`), and consolidate Meta/WhatsApp webhook ingestion behind one single signature-verified, idempotent ingress router.
- **Affected roles**: International multi-country organizations, any end user receiving WhatsApp reminders/OTP/alerts.
- **Required conditions**: Multi-country customer base with overlapping trailing 10 digits sends `STOP`/`START`.
- **Business impact**: Unauthorized suppression of critical task/approval notifications for another user in a different country, or unintended re-opt-in; higher regression risk across split webhook controllers.
- **Security impact**: Cross-user identity collision & opt-out spoofing across country codes.
- **Founder explanation**: When someone sends "STOP" on WhatsApp, part of the backend only checks the last 10 digits of the phone number without the country code — so someone in another country with the same last 10 digits could accidentally silence your notifications.
- **Safe local verification procedure**: Seed synthetic User A (`+1 9990001111`) and User B (`+91 9990001111`) in local integration tests; simulate verified inbound `STOP` payload from `+91 9990001111` into `applyInbound` and verify whether User A's preference changes.
- **Recommended fix**: Replace `endsWith: from.slice(-10)` in `whatsapp-cloud.service.ts:776-778` with `WhatsappIdentityService` strict E.164 normalization/lookup, and unify the fragmented webhook controllers into one audited Meta Cloud webhook entrypoint.
- **Regression tests required**: Integration test with international colliding suffixes (`+1` vs `+44`/`+91`) verifying isolated opt-out; webhook controller consolidation/signature-check tests.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. External Provider Boundary & Unverified Items

To comply strictly with Audit Rule 8 and §17 ("Separate current implementation findings from external provider policy questions that require official documentation verification"):
- **Verified in repository code**: Signature verification paths (`NotificationWebhookService`, `WhatsappInboundService`), opt-out logic, E.164 matching in `WhatsappIdentityService`, and multi-workspace assistant conversation state tracking.
- **Requires External Verification Against Official Docs / Sandbox (NOT executed in audit)**:
  - Meta WhatsApp Business Cloud API v19+/v20+ exact 24-hour Customer Service Window template enforcement edge cases when using IntellixAPI/Meta Cloud templates in production.
  - Real carrier/WhatsApp delivery receipts (`SENT`/`DELIVERED`/`READ`) and OTP delivery latency (`AGENTS.md` §1.4 marks OTP Provider Docs `BLOCKED`).
  - No live WhatsApp messages or external webhook calls were sent during this read-only audit.

---

## 4. Verification Status Summary
- `PHX-029` (`slice(-10)` collision + 3 split controllers) confirmed in source; must be resolved alongside `PHX-012` (throttle TTL) before exposing multi-country WhatsApp production traffic.

---

# 12 — Automation Studio and Integration Hub

> **Audit Scope**: Simple & visual Automation Rules/Workflows (`automation-rules`, `automation-runtime`, `automation-actions`, `automation-webhooks`), transactional outbox dispatch (`outbox.service.ts`), Integration Hub catalog (`integrations-hub/catalog.ts`), MCP integration (`mcp-connections`, `mcp-server`), SSRF protections (`net-guard.ts`, `database-host-guard.ts`), and external database connector guards (`databases.controller.ts`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-018`, `PHX-030`, `PHX-031`, `PHX-038`.

---

## 1. Module Coverage & Architectural Assessment

Automation & Integrations encompass:
- Event-driven Outbox (`backend/src/modules/events/outbox.service.ts:168-270`)
- Runtime Execution Engine (`automation-runtime.service.ts:155-308,380-580`)
- Rule Authoring & Webhook Handlers (`automation-rules.service.ts:515-615`, `automation-actions.service.ts:1-340,560-665`, `automation-webhooks.service.ts:100-209`)
- External Connector Security (`net-guard.ts:1-224`, `database-host-guard.ts:1-103`)
- MCP Client/Server Platform (`mcp-connections.service.ts:70-160,410-510`, `mcp-server.service.ts:210-310,369-467`)
- Integration Catalog (`integrations-hub/catalog.ts:1-100`)

Notable strengths verified:
- **`DatabaseHostGuard` (`database-host-guard.ts:1-103`)** explicitly guards outbound database host connections against private/loopback ranges with stricter resolution handling than generic web fetches.
- **No Fake Slack Integration Implementation**: Inspection of `integrations-hub/catalog.ts` confirms Slack is **not** falsely mocked as a working connector in the backend catalog; however, `mobile-frontend`'s `featureParityRegistry.ts:331-335` inaccurately still advertises a Slack integration (`PHX-038`, P2).

Remaining defects across runtime governance, outbound SSRF, MCP CORS, and development-fallback SSRF guards:
1. **Active Automation Execution Ignores Disabled Target Modules (`PHX-031`, P2)** (`automation-runtime.service.ts:208-305`).
2. **SSRF DNS-Rebinding TOCTOU in `guardedFetch` + Unconstrained MCP Server CORS (`PHX-030`, P2)**.
3. **SSRF Policy Weakening Under Default `NODE_ENV=development` (`PHX-018`, P1)** (`net-guard.ts:18-20`).

---

## 2. Detailed Findings

### PHX-030 — Outbound `guardedFetch` lacks DNS-pinned IP connection (DNS-rebinding TOCTOU) & `McpServerController` has unconstrained CORS
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: SSRF Guard (`net-guard.ts`) & MCP Server (`mcp-server`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/common/network/net-guard.ts` (path verified via Code Map `net-guard.ts`), `backend/src/modules/mcp-server/...`
- **Exact line numbers**: `net-guard.ts:160-176`; `mcp-server.service.ts:210-310,369-467` (and `McpServerController` CORS config)
- **Relevant function or component**: `guardedFetch` (`assertPublicHost` -> `fetch`); `McpServerController` CORS configuration
- **Root cause**:
  1. `guardedFetch` validates `assertPublicHost(url)` via DNS lookup and then passes the original hostname URL string to `fetch(url)`. A malicious external DNS server returning TTL=0 (`1.2.3.4` on first lookup, `169.254.169.254` or `127.0.0.1` milliseconds later on `fetch`'s own DNS resolution) bypasses the public-IP guard (classic DNS-rebinding TOCTOU — unlike `database-host-guard.ts`).
  2. `McpServerController` exposes unconstrained CORS origin configuration.
- **Current behavior**: Outbound webhook/automation HTTP requests and MCP remote calls protected by `guardedFetch` are theoretically vulnerable to DNS rebinding toward VPC metadata IPs (`169.254.169.254`), Docker Redis/PostgreSQL, or localhost services.
- **Expected behavior**: Resolve and validate the destination IP once, connect directly via resolved IP using custom undici/http Agent dispatcher (preserving original `Host` header and TLS SNI `servername`), disable redirects or re-validate every redirect hop via the same pinned connector, and restrict MCP CORS origins explicitly.
- **Affected roles**: Any workspace admin/automation author configuring outbound webhook URLs or MCP server connections.
- **Required conditions**: Attacker controls an authoritative DNS server for a custom domain and triggers an automation webhook or MCP test fetch.
- **Business impact**: Potential exposure of internal cloud/VPS metadata or unauthenticated localhost services in cloud/container deployments.
- **Security impact**: SSRF protection bypass via DNS rebinding; permissive cross-origin exposure on MCP server endpoints.
- **Founder explanation**: When automation webhooks check whether an external web address is safe (not pointing inside our private servers), the check and the actual request look up the address separately — a trick DNS server could swap the safe public IP for an internal server IP in the split second between checking and connecting.
- **Safe local verification procedure**: Unit-test `guardedFetch` with a mocked DNS resolver returning a public IP on the 1st `dns.lookup` call and `127.0.0.1` on the 2nd call; confirm `guardedFetch` blocks or pins the 1st validated IP instead of re-resolving.
- **Recommended fix**: Pin the validated IP address from `assertPublicHost` into an Undici/Node dispatcher (`connect: { lookup }` returning the pinned validated IP, plus manual redirect re-validation), and replace permissive MCP CORS with an explicit allowed-origin policy.
- **Regression tests required**: Unit test mocking two-phase DNS resolution (public -> private) verifying `guardedFetch` does not connect to the private IP; CORS header regression test on MCP server routes.
- **Dependencies**: Related to `PHX-018` (`net-guard.ts:18-20` dev mode check).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-031 (Automation Scope) — Automation runtime executes active rules even after the target workspace module is disabled
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Automation Runtime (`automation-runtime`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/automation/automation-runtime.service.ts` (exact verified service `automation-runtime.service.ts`)
- **Exact line numbers**: `208-305`
- **Relevant function or component**: `AutomationRuntimeService` rule dispatch/evaluation path
- **Root cause**: `AutomationRuntimeService` filters rules by workspace and `isActive`/published status, but does not cross-check whether the workspace's target module entitlement/flag (or feature module) for the rule's trigger/action domain remains enabled.
- **Current behavior**: If a workspace admin disables a module (or downgrades/loses a module entitlement such as HRMS or Location), previously published automation rules tied to that module continue firing in the background when internal events fire.
- **Expected behavior**: Check `SubscriptionService` / workspace enabled modules before dispatching rule triggers and executing module-bound actions, pausing or cleanly skipping disabled-module executions with explicit audit/execution logs.
- **Affected roles**: Workspace Admins, Subscription Managers, Automation Admins.
- **Required conditions**: Rule published -> target module subsequently disabled or plan downgraded -> triggering event arrives.
- **Business impact**: Confusing "ghost" notifications/webhooks/mutations occurring in features the customer intentionally turned off or no longer pays for.
- **Security impact**: Module-entitlement bypass via pre-existing automation rules.
- **Founder explanation**: If a company turns off a module (or downgrades its plan), automated rules created earlier for that module keep running quietly in the background anyway.
- **Safe local verification procedure**: Publish a rule in a local workspace, disable the relevant module on the workspace settings/subscription, emit the trigger event to the outbox, and observe execution log creation.
- **Recommended fix**: Enforce workspace module-enablement & subscription entitlement verification inside `AutomationRuntimeService` immediately prior to queuing/executing each rule action.
- **Regression tests required**: Integration test publishing an automation rule, disabling its module/feature entitlement, emitting the trigger event, and asserting skipped execution with a clear `MODULE_DISABLED` audit status.
- **Dependencies**: Integrates with `SubscriptionService`.
- **Previously reported**: New in Phoenix audit (addresses Edge Case §30 directly).
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. Verification Status Summary
- `outbox.service.ts`, `automation-runtime.service.ts`, `automation-actions.service.ts`, `automation-rules.service.ts`, `automation-webhooks.service.ts`, `mcp-connections.service.ts`, `mcp-server.service.ts`, `net-guard.ts`, and `database-host-guard.ts` audited.
- Backend `NODE_ENV` guard risk (`PHX-018`) directly impacts `net-guard.ts:18-20` when deployed without explicit `NODE_ENV=production`.

---

# 13 — Departments, Workload and Remaining Modules

> **Audit Scope**: Departments (`departments`), Workload & Capacity (`workload`), Dashboards (`dashboards`), Analytics (`analytics`), Reports & Exports (`reports`, `report-access`), Ideas (`ideas`, `idea-conversion`), Global Search (`productivity-views`), Activity Logs (`activity-feed`), Notifications (`notification-engine`, `push-transport`), and Supporting Modules.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-003`, `PHX-004`, `PHX-007`, `PHX-008`, `PHX-037`, `PHX-039`.

---

## 1. Module Coverage & Architectural Assessment

Supporting operational modules aggregate tasks, employees, files, and analytics across the workspace. Precisely because they act as **cross-cutting aggregators**, any omitted project/task/team filter in these modules turns into a **confidential-data side channel** bypassing private project or scoped RBAC restrictions!

This audit uncovered **two P0 critical leaks (`PHX-003`, `PHX-004`)**, **two P1 leaks/injection flaws (`PHX-007`, `PHX-008`)**, and **two P2 defects (`PHX-037`, `PHX-039`)** in these aggregator modules:
- **`PHX-003` (P0)**: `departments.service.ts:1223-1365` (`getDepartmentTasks`, `getDepartmentReports`) omits project and task visibility scoping, exposing `PRIVATE`/`RESTRICTED` project tasks through the department lens.
- **`PHX-004` (P0)**: `workload.service.ts:28-56,183-217` (`workloadLimit`/`getWorkspaceWorkload`) aggregates tasks across `PRIVATE`/`RESTRICTED` projects without filtering project membership.
- **`PHX-007` (P1)**: `productivity-views.service.ts:570-580,672-685` (`searchWorkspace`) leaks unattached `projectId: null` items and internal task attachments to restricted/external viewers.
- **`PHX-008` (P1)**: `activity-feed.service.ts:952-1023,1055` (`exportActivity`) lacks PII export authorization, exposes phone/email columns, and omits CSV formula-injection escaping.
- **`PHX-039` (P2)**: `reports.service.ts:524-537,571-596` (`getSharedReportByToken`) omits checking `visibility === 'PRIVATE'` on saved-report token links.
- **`PHX-037` (P2)**: Dual reporting subsystems coexist (`Reports` / `ProductivityViews` vs `Analytics` / legacy report services), fragmenting UX and permission checks.

Positive verified items:
- `NotificationEngineService` uses clean `directMap` dispatch checks (`notification-engine.service.ts:258-340,814-914`).
- `DashboardsService` (`70-160`), `AnalyticsService.getOperationalInsights` (`595-695`), `ReportsController` (`140-215`), and `IdeaConversionService` (`205-270`) show historical remediation fixes verified in Report `03` (including dashboard creation permission enforcement replacing the historical viewer-bypass bug).

---

## 2. Detailed Findings

### PHX-003 — `getDepartmentTasks` & `getDepartmentReports` leak private/restricted project tasks
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Departments (`departments`)
- **Affected platform**: Backend (exposed to Web & Mobile UI)
- **Exact file path**: `backend/src/modules/departments/departments.service.ts`
- **Exact line numbers**: `1223-1365`
- **Relevant function or component**: `DepartmentsService.getDepartmentTasks`, `DepartmentsService.getDepartmentReports`
- **Root cause**: Task and report aggregation filters by `departmentId` and `workspaceId` without intersecting the caller's visible project set or `task-read-policy` visibility filter.
- **Current behavior**: Any workspace user allowed to view a department's tasks or department reports sees confidential task titles, statuses, and metrics belonging to `PRIVATE` or `RESTRICTED` projects they are excluded from.
- **Expected behavior**: Filter all queried tasks in `getDepartmentTasks` and `getDepartmentReports` through `ProjectAccessService` / `task-read-policy` visibility criteria for the caller's role and project memberships.
- **Affected roles**: Department Members, External/Restricted Viewers, Employees outside confidential projects.
- **Required conditions**: A `PRIVATE` or `RESTRICTED` project creates tasks tagged with/assigned under a department visible to non-project-members.
- **Business impact**: Confidential executive, HR, or client project tasks inside `PRIVATE` projects leak across the entire department.
- **Security impact**: Cross-project confidential data exposure (Authorization Bypass).
- **Founder explanation**: Even if a project is marked Private so only the CEO and Finance can see it, anyone in the same department who opens the Department Tasks or Department Reports tab can see those private project tasks.
- **Safe local verification procedure**: Create a `PRIVATE` project with a confidential task assigned inside Department D; log in as a standard employee in Department D (not a project member) and call department tasks/reports endpoints.
- **Recommended fix**: Reuse `ProjectAccessService.buildReadableTaskWhere(...)` / `task-read-policy.helper.ts` in both `getDepartmentTasks` and `getDepartmentReports`.
- **Regression tests required**: Integration test asserting confidential `PRIVATE`/`RESTRICTED` project tasks are excluded from department task lists and report counts for non-members.
- **Dependencies**: Align with `PHX-002` and `PHX-004`.
- **Previously reported**: Yes (Department-level leaks in historical audit).
- **Current verification status**: `NOT FIXED` / `PARTIALLY FIXED` (leaks remain active at `1223-1365`).

---

### PHX-004 — `workload` endpoint aggregates tasks from `PRIVATE`/`RESTRICTED` projects without project visibility filter
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: Workload & Capacity (`workload`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/workload/workload.service.ts`
- **Exact line numbers**: `28-56,183-217`
- **Relevant function or component**: `WorkloadService.workloadLimit`, `WorkloadService.getWorkspaceWorkload`
- **Root cause**: Queries aggregate user task assignments across the workspace (`:183-217`) without filtering out tasks belonging to `PRIVATE`/`RESTRICTED` projects inaccessible to the caller (or respects only workspace/dept level, missing project visibility).
- **Current behavior**: Users viewing Workload / Capacity inspect task loads and project references originating from private/restricted projects they do not belong to.
- **Expected behavior**: Apply the caller's project/task readability filter (`ProjectAccessService` / `task-read-policy`) before counting or listing tasks in workload responses.
- **Affected roles**: Team Leads, Members, Viewers with access to Workload views.
- **Required conditions**: Employees hold tasks in both public and `PRIVATE`/`RESTRICTED` projects.
- **Business impact**: Exposure of confidential project activity and sensitive executive/M&A/HR task allocations via capacity views.
- **Security impact**: Private project visibility bypass.
- **Founder explanation**: Opening the team Workload chart reveals confidential work assigned inside private projects to anyone allowed to view workload.
- **Safe local verification procedure**: Assign confidential tasks inside a `PRIVATE` project to Employee E; query `getWorkspaceWorkload` as non-project-member Manager M and inspect returned task items/counts.
- **Recommended fix**: Intersect `tasks` query filter in `WorkloadService` with the shared `task-read-policy` visible-project/task clause.
- **Regression tests required**: Integration tests validating `PRIVATE`/`RESTRICTED` tasks never appear or leak titles/details in unauthorized workload queries.
- **Dependencies**: Coordinates with `PHX-002` and `PHX-003`.
- **Previously reported**: Yes (Workload data leaks in historical audit).
- **Current verification status**: `NOT FIXED`.

---

### PHX-007 — Global search (`searchWorkspace`) leaks unattached `projectId: null` list items and internal task attachments
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Global Search (`productivity-views`)
- **Affected platform**: Backend (exposed to Web & Mobile Command Palette / Search)
- **Exact file path**: `backend/src/modules/productivity-views/productivity-views.service.ts`
- **Exact line numbers**: `570-580,672-685`
- **Relevant function or component**: `ProductivityViewsService.searchWorkspace`
- **Root cause**: Search queries on lists (`projectId: null`) and task attachments omit external-client/restricted-user boundaries (`EXTERNAL_CLIENT`, guest, and private-attachment flags).
- **Current behavior**: Restricted users or external clients running global workspace search discover internal lists without a project (`projectId: null`) and internal-only task attachment records.
- **Expected behavior**: Apply strict actor visibility filtering (especially excluding unattached internal lists and internal attachments for `EXTERNAL_CLIENT`, `GUEST`, and non-authorized members).
- **Affected roles**: External Clients, Guests, Restricted Members.
- **Required conditions**: Workspace has internal `projectId: null` lists or internal attachments matching query term.
- **Business impact**: Leakage of internal task files and company operational lists to external clients/guests via Global Search.
- **Security impact**: Search-index / cross-role data leakage.
- **Founder explanation**: An invited outside client typing words into the top search bar can uncover internal company file attachments and standalone task lists that were never shared with them.
- **Safe local verification procedure**: Seed an internal attachment and `projectId: null` task list containing keyword `"Confidential"` in Workspace A; search `"Confidential"` as `EXTERNAL_CLIENT` and inspect hits.
- **Recommended fix**: Exclude `projectId: null` results for non-internal roles (`EXTERNAL_CLIENT`, `GUEST`, `PROJECT_COLLABORATOR`), and enforce `assertTaskReadable` / internal-comment-attachment rules across all search result branches.
- **Regression tests required**: Integration tests verifying `EXTERNAL_CLIENT` and `GUEST` receive 0 results for internal attachments and unattached lists in `searchWorkspace`.
- **Dependencies**: Sync with `PHX-014` (`EXTERNAL_CLIENT` missing from `restricted-scope.service.ts`).
- **Previously reported**: Yes (Remaining Modules / Search Scope Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-008 — Activity CSV export omits PII export permission, includes phone/email, and lacks CSV formula escaping
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Activity Feed (`activity-feed`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/activity-feed/activity-feed.service.ts`
- **Exact line numbers**: `952-1023,1055`
- **Relevant function or component**: `ActivityFeedService.exportActivity`
- **Root cause**: Export endpoint does not require an explicit PII/export permission, serializes user email and phone fields into CSV rows, and outputs raw cell strings without neutralizing leading `=`, `+`, `-`, `@`, `\t`, `\r` formula characters.
- **Current behavior**: Non-privileged activity readers can exfiltrate employee/user phone & email PII in CSV dumps, and malicious display names/descriptions beginning with `=CMD(...)` trigger Excel/Sheets CSV formula injection when opened by admins.
- **Expected behavior**: Enforce explicit export/PII permission (`ACTIVITY_EXPORT` / `REPORTS_EXPORT`), omit unnecessary PII (`phone`, `email`) unless authorized, and neutralize CSV formula prefixes before quoting.
- **Affected roles**: Company Admins/HR opening exported CSVs (victims of formula injection); any user with activity view exporting PII.
- **Required conditions**: User updates their display name or activity text with a formula prefix and admin runs `exportActivity`.
- **Business impact**: Unauthorized employee PII exfiltration and workstation spreadsheet command execution/data exfiltration via Excel formulas.
- **Security impact**: PII Exposure + CSV Formula Injection (`CWE-1236`).
- **Founder explanation**: Activity CSV exports include staff emails and phone numbers without an explicit export permission, and fail to neutralize spreadsheet formulas (`=SUM...`) that could run dangerous commands when opened in Excel.
- **Safe local verification procedure**: Set a synthetic task title/note to `=1+1` and inspect exported bytes returned by `exportActivity` for an unescaped `=1+1` cell and unredacted phone/email columns.
- **Recommended fix**: Require explicit export permission on controller/service, drop phone/email from standard activity CSVs, and pass all exported string cells through a shared CSV sanitizer (`'` prefix on `^[=+\-@\t\r]`).
- **Regression tests required**: Unit tests verifying formula-prefix sanitization (`=`, `+`, `-`, `@`, `\t`) and integration test verifying `403` without export permission.
- **Dependencies**: Audit other CSV exporters (`hrms-employees.service.ts`, `AdjustmentLedgerPanel`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-039 — Shared report token lookup (`getSharedReportByToken`) omits `visibility === 'PRIVATE'` check
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Reports (`reports`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/reports/reports.service.ts`
- **Exact line numbers**: `524-537,571-596`
- **Relevant function or component**: `ReportsService.getSharedReportByToken`
- **Root cause**: When resolving a saved report by share token (`shareToken`), the lookup fails to check whether the report's `visibility` was subsequently restricted to `PRIVATE` (or verify caller ownership when `PRIVATE`).
- **Current behavior**: A previously issued share token continues serving a report even after the owner switches its visibility setting to `PRIVATE`.
- **Expected behavior**: Reject token-based access whenever `report.visibility === 'PRIVATE'` unless the caller is the authenticated owner (or require token revocation/rotation upon switching to `PRIVATE`).
- **Affected roles**: Report Creators, Workspace Members, Unauthenticated/Token Holders.
- **Required conditions**: Report previously had an active `shareToken` and owner changes visibility to `PRIVATE`.
- **Business impact**: Reports believed to be made private remain accessible via historical share URLs.
- **Security impact**: Stale share-token authorization bypass.
- **Founder explanation**: If you create a shareable link for a report and later switch that report to "Private", anyone who still has the old link can still open it.
- **Safe local verification procedure**: Generate a shared report token, update the saved report's visibility to `PRIVATE`, and request `getSharedReportByToken` with the token.
- **Recommended fix**: Enforce `if (report.visibility === 'PRIVATE' && report.createdById !== actorUserId)` rejection in `getSharedReportByToken` AND clear/revoke `shareToken` whenever visibility transitions to `PRIVATE`.
- **Regression tests required**: Integration test ensuring old `shareToken` returns `403`/`404` after toggling saved report visibility to `PRIVATE`.
- **Dependencies**: Coordinates with `PHX-037` dual report cleanup.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. Verification Status Summary
- All `departments`, `workload`, `dashboards`, `analytics`, `reports`, `ideas`, `productivity-views`, `activity-feed`, and `notifications` core paths inspected.
- Multiple historical dashboard/analytics bugs were verified fixed (documented in Report `03`), while aggregator scope leaks `PHX-003`, `PHX-004`, `PHX-007` remain high-priority blockers.

---

# 14 — Billing, Subscription and Financial Integrity

> **Audit Scope**: Organization & Personal plans (`billing`, `portal.service.ts`, `modular.controllers.ts`, `modular-portal.service.ts`, `customer.controllers.ts`), Subscriptions & Module/Seat Entitlements (`subscription.service.ts`), Centralized & Workspace Wallets (`central-wallet.service.ts`, `wallets.service.ts`), Payment Gateways (`Razorpay`/`Stripe` in `gateways.ts`), AI Billing (`ai-billing.service.ts`), Invoices, Trials, and Webhook Reconciliation.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-015`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-028`, `PHX-031`, `PHX-033`, `PHX-037`.

---

## 1. Module Coverage & Architectural Assessment

Inspected modules and files:
- `backend/src/modules/billing/billing.service.ts` (`300-564,840-931`)
- `backend/src/modules/billing/gateways.ts` (`1-100,170-268`)
- `backend/src/modules/billing/customer.controllers.ts` (`1-90`)
- `backend/src/modules/billing/portal.service.ts` (`1-305`)
- `backend/src/modules/billing/modular.controllers.ts` (`1-100`) & `modular-portal.service.ts` (`1-100`)
- `backend/src/modules/wallets/central-wallet.service.ts` (`462-655`) & `wallets.service.ts` (`35-177,215-277`)
- `backend/src/modules/subscription/subscription.service.ts`
- `backend/src/modules/ai-billing/ai-billing.service.ts` (`:813`) & `platform-ai-control.controller.ts` (`:399`)
- Web UI: `web-frontend/src/app/billing/page.tsx` (`1-100`), `web-frontend/src/components/billing/PersonalBilling.tsx` (`1-100`)

Notable financial strengths verified in source:
- **Wallet Concurrency & Idempotency**: `CentralWalletService` (`462-655`) and `WalletsService` (`35-177,215-277`) implement transactional row locking / atomic debit guards and idempotency keys for wallet credits and debits, preventing classic negative-balance races on direct wallet calls.
- **Payment Gateway Signature Handling**: `gateways.ts` (`1-100,170-268`) handles Razorpay and Stripe webhook signature checks and idempotent billing reconciliation inside `BillingService` (`300-564,840-931`).
- **Personal Billing Accessibility**: `customer.controllers.ts`, `portal.service.ts`, `billing/page.tsx`, and `PersonalBilling.tsx` expose dedicated personal billing access without requiring organization-level admin roles (`PERSONAL` workspace billing regression check passed in source).

Critical & High risks that threaten financial & SaaS billing integrity:
1. **Seat-Limit Subscription Bypass (`PHX-015`, P1)**: `WorkspacesService.reactivateMember` bypasses seat quota limits for `SUSPENDED` members, and `convertGuestToMember` bypasses seat checks and owner protections.
2. **Active Automations Bypass Module-Disablement / Downgrade (`PHX-031`, P2)**: `AutomationRuntimeService` continues running rules tied to disabled/unsubscribed modules.
3. **Floating-Point Drift in AI Nano-Dollar Billing (`PHX-031`, P2)**: `ai-billing.service.ts:813` (`::float8`) and `platform-ai-control.controller.ts:399` (`Math.round(dto.amountUsd * 1e9)`).
4. **Cascade Deletion on Financial & Ledger Records (`PHX-033`, P1)**: `schema.prisma` sets `onDelete: Cascade` on `AiCreditEntry`, `HrmsPayrollRun`, `HrmsPayslip`, and `HrmsLoanRepayment` from `Workspace` / `Employee`.
5. **Dual / Legacy vs Modular Billing Portal Coexistence (`PHX-037`, P2)**: Both `portal.service.ts` and `modular-portal.service.ts` / `modular.controllers.ts` serve overlapping subscription/billing concerns, increasing divergence risk when changing pricing plans or seat rules.

Note on live gateway verification: **Zero real Razorpay/Stripe API calls or monetary charges** were executed per Mandatory Audit Rule 8.

---

## 2. Detailed Cross-Referenced Findings

### PHX-015 (Billing / Seat Integrity Scope) — Seat-limit enforcement bypass in member reactivation & guest conversion
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Workspaces Membership & Subscriptions (`workspaces.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/workspaces/workspaces.service.ts`
- **Exact line numbers**: `2532-2540,3049-3163`
- **Relevant function or component**: `reactivateMember`, `convertGuestToMember`
- **Root cause**: Active subscription seat validation (`SubscriptionService` seat check) runs on normal invitations/member additions, but `reactivateMember` (specifically transitioning `SUSPENDED` members back to `ACTIVE`) and `convertGuestToMember` skip or inconsistently apply active seat quota checks.
- **Current behavior**: A tenant on a capped seat plan (e.g., 5 paid seats) can invite extra users as free/guest seats or suspend/reactivate users to exceed paid seat limits without upgrading their subscription.
- **Expected behavior**: Wrap both `reactivateMember` and `convertGuestToMember` inside transactional seat-count verification (`SELECT ... FOR UPDATE` / serialized seat lock on subscription row) rejecting additions exceeding `maxSeats`.
- **Affected roles**: Workspace Admins, Owners, Guests, Billing Finance.
- **Required conditions**: Organization is at 100% seat utilization and reactivates a `SUSPENDED` member or converts a `GUEST` to paid `MEMBER`.
- **Business impact**: Direct SaaS subscription revenue leakage via free seat expansion.
- **Security impact**: Entitlement/plan-limit bypass (also pairs with guest-to-member role/owner protection gaps documented in Report `05`).
- **Founder explanation**: Companies that hit their paid user limit can turn free Guests into full Members or reactivate suspended staff to add extra unpaid seats without upgrading their plan.
- **Safe local verification procedure**: Cap synthetic Workspace A at `maxSeats = 2` with 2 active members + 1 guest/suspended user; call `convertGuestToMember` and `reactivateMember` and verify `402`/`403` vs silent `200`.
- **Recommended fix**: Route every transition into a billable active membership state (`acceptInvite`, `addMember`, `reactivateMember`, `convertGuestToMember`) through a single transactional `SubscriptionService.assertSeatAvailableAndIncrement(...)`.
- **Regression tests required**: Concurrency & quota tests verifying hard rejection when seat limit is reached across invitation, reactivation, and guest promotion.
- **Dependencies**: See Report `05` (`PHX-015` full detail).
- **Previously reported**: Yes (Billing / RBAC Guest conversion).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-033 (Financial Data Retention Scope) — `onDelete: Cascade` on Payroll, Loan, and AI Credit Ledger models
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Prisma Schema (`schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: Foreign keys linking `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, and `ApprovalAuditLog` to `Workspace` / `Employee`
- **Relevant function or component**: Prisma relation `onDelete: Cascade` definitions
- **Root cause**: Core accounting, payroll, loan repayment, AI ledger, and compliance audit models specify `onDelete: Cascade` toward parent `Workspace` or `Employee` records instead of `Restrict` / `SetNull` + immutable archival.
- **Current behavior**: Any code path, maintenance script, or future cleanup performing a physical `DELETE` on an `Employee` or `Workspace` row causes PostgreSQL to silently wipe historical payslips, loan repayments, AI credit entries, and audit trails.
- **Expected behavior**: Enforce `onDelete: Restrict` on financial ledger, payroll, payslip, loan repayment, and audit models so PostgreSQL blocks hard deletion of referenced parents, mandating soft deletion (`deletedAt`/`archivedAt`) exclusively.
- **Affected roles**: Platform Admins, Workspace Owners, Payroll Auditors, Finance Teams.
- **Required conditions**: Physical `delete` execution against `Employee` or `Workspace`.
- **Business impact**: Irreversible destruction of tax/payroll statutory records, financial invoices/credits ledger history, and forensic audit logs.
- **Security impact**: Financial integrity & audit-trail destruction risk (violates enterprise accounting retention expectations and `AGENTS.md` §4 zero-data-loss principles).
- **Founder explanation**: The database rules are currently wired so that deleting an employee or company record automatically erases all of their historical payslips, loan repayments, AI billing entries, and audit logs along with them.
- **Safe local verification procedure**: Inspect `schema.prisma` `onDelete: Cascade` clauses on financial & audit relations; attempt delete in local synthetic test transaction (rolling back) to confirm cascading wipe.
- **Recommended fix**: Change `onDelete: Cascade` to `onDelete: Restrict` across all financial (`HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`) and immutable audit tables via safe forward-only Prisma migration.
- **Regression tests required**: Integration test proving PostgreSQL rejects physical `Employee`/`Workspace` deletion when financial/audit children exist, enforcing soft-delete deactivation instead.
- **Dependencies**: Report `15` (`PHX-033`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### Summary of Billing, Payroll & AI Cost Exposure Vectors (§36 Q9)
| Vector | Mechanism | Impact | Audit ID |
|---|---|---|---|
| **Seat Bypass** | `reactivateMember` / `convertGuestToMember` skip quota cap | Unpaid active seats | `PHX-015` |
| **Throttle Collapse** | Global 60 ms throttle TTL allows flood against AI/Voice/WA endpoints | Massive upstream LLM/Whisper/SMS bill | `PHX-012` |
| **Unrestricted Google Maps** | Global shared Google quota counter without per-tenant caps | Unbounded GCP Maps spend / DoS | `PHX-011` |
| **Payroll Retro Self-Approval** | Preparer self-approves backdated salary adjustments & reverses runs alone | Unauthorized company salary disbursement | `PHX-025` |
| **Expense Double-Approve** | Non-atomic decision race / approval-bypass in Expenses & Benefits | Duplicate reimbursement payout | `PHX-026` |
| **AI Float Drift** | `::float8` and `Math.round(amountUsd * 1e9)` conversion | Ledger drift vs LLM invoices | `PHX-031` |
| **Float Attendance Days** | 16 `Float` columns feeding HRMS/Payroll | Payroll fraction drift | `PHX-028` |

---

## 3. Verification Status Summary
- `CentralWalletService` and `WalletsService` atomic debit/idempotency primitives inspected and sound.
- Personal billing endpoints and Web UI routes inspected (`PersonalBilling.tsx`, `billing/page.tsx`).
- Unresolved `P1`/`P2` financial gaps (`PHX-015`, `PHX-031`, `PHX-033`, plus `PHX-012`, `PHX-025`, `PHX-026`, `PHX-028`) preclude billing & financial production sign-off.

---

# 15 — Database, Performance and Scalability

> **Audit Scope**: PostgreSQL + Prisma schema (`398` models, `11,346` lines), `83` migration directories, cascade delete rules, missing indexes, float vs Decimal precision, Redis connection lifecycle, throttling configuration, single-host concurrency/IO bottlenecks, and growth-scenario estimates (`§22`–`§23`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-011`, `PHX-012`, `PHX-024`, `PHX-028`, `PHX-031`, `PHX-032`, `PHX-033`, `PHX-034`.

---

## 1. Schema & Migration Health Overview

- **Schema Validation**: `npx prisma validate` executed cleanly (`exit 0`).
- **Schema Scale**: `backend/prisma/schema.prisma` contains **`398` models** (`11,346` lines) backed by **`83` migration directories** (up from `78` documented in historical `.ai/` notes).
- **Schema Integrity Defects**: Four distinct database-level issues affect data safety, payroll execution, arithmetic precision, and query scalability under load (`PHX-024`, `PHX-028`, `PHX-031`, `PHX-033`).

---

## 2. Detailed Database Findings

### PHX-033 — Unsafe `onDelete: Cascade` on financial/audit tables & `787` foreign-key `*Id` columns lacking leading indexes
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Database Schema & Indexing (`backend/prisma/schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: Across `398` model definitions (`11,346` lines verified)
- **Relevant function or component**: Foreign-key relations and `@@index` declarations
- **Root cause**:
  1. **Dangerous Cascade Deletions**: Financial ledger, payroll, loan repayment, and compliance audit tables — specifically `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, and `ApprovalAuditLog` — use `onDelete: Cascade` from `Workspace` or `Employee`.
  2. **Missing FK Indexes**: Static schema scan reveals **`787` foreign-key `*Id` columns** without a leading `@@index` or `@@unique` index (notably high-frequency lookup keys such as `Task.{workspaceId,projectId,statusId}`, `ProjectMember.userId`, and `WorkspaceMembership.roleId`).
- **Current behavior**:
  1. Hard-deleting a parent `Workspace` or `Employee` silently cascades in PostgreSQL and destroys statutory payroll history, payslips, AI credit entries, and audit trails.
  2. Frequent JOINs, user membership lookups (`ProjectMember.userId`), role lookups (`WorkspaceMembership.roleId`), and kanban board queries (`Task(workspaceId, projectId, statusId)`) degrade toward sequential scans as tables grow into hundreds of thousands or millions of rows.
- **Expected behavior**:
  1. Financial, payroll, AI billing, and immutable audit models must enforce `onDelete: Restrict` so PostgreSQL refuses physical deletion of referenced parents, mandating soft deletion (`deletedAt`/`status`) everywhere.
  2. Add composite tenant-leading `@@index([workspaceId, ...])` and parent-delete/reverse-FK `@@index([userId])`, `@@index([roleId])` definitions via non-blocking `CREATE INDEX CONCURRENTLY` migrations.
- **Affected roles**: All tenants as row volume grows; Finance/Audit/Owners in case of accidental deletes.
- **Required conditions**: Data growth toward multi-tenant scale, or any physical delete executed against `Workspace`/`Employee`.
- **Business impact**: Severe query latency degradation on core Kanban boards and dashboards; catastrophic irrecoverable loss of financial and audit history upon accidental record deletion.
- **Security impact**: Audit-trail destruction risk & performance-degradation DoS under load.
- **Founder explanation**: First, deleting an employee or company row is wired in the database to wipe out all their historical payslips, AI billing logs, and audit logs. Second, 787 lookup columns (including core task boards and user-membership tables) lack database indexes—so searches slow down drastically as customer data grows.
- **Safe local verification procedure**: Run static inspection of `schema.prisma` for `onDelete: Cascade` on payroll/audit models and compare `*Id` fields against declared `@@index`/`@@unique`; run `EXPLAIN ANALYZE` on synthetic 100k-row `Task` and `LocationPoint` tables locally.
- **Recommended fix** *(Design guidance only — do not run now)*:
  - Replace `onDelete: Cascade` -> `onDelete: Restrict` on `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, `ApprovalAuditLog`.
  - Prioritize adding composite indexes starting with hot paths (`Task(workspaceId, projectId, statusId)`, `ProjectMember(userId, projectId)`, `WorkspaceMembership(roleId)`, `LocationPoint(workspaceId, recordedAt)`) via online `CONCURRENTLY` index creation.
- **Regression tests required**: Schema integrity check script in CI verifying zero `onDelete: Cascade` on financial/audit tables and verifying presence of required composite indexes on `Task`, `ProjectMember`, `WorkspaceMembership`, `LocationPoint`.
- **Dependencies**: Must uphold `AGENTS.md` §4 rule preserving all live data (`prisma migrate deploy` only, zero data loss).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source.

---

### PHX-032 — Redis permanently gives up reconnecting after 3 retries in production (`AUD-07`)
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Redis Infrastructure (`RedisService`)
- **Affected platform**: Backend / Caching / Queues / Rate Limiting
- **Exact file path**: `backend/src/common/redis/redis.service.ts` (service `redis.service.ts`)
- **Exact line numbers**: `28-33`
- **Relevant function or component**: `RedisService` `retryStrategy`
- **Root cause**: `retryStrategy` returns `null` after only `3` failed reconnection attempts in production.
- **Current behavior**: During a brief Redis restart, VPS update, or network blip lasting more than a few seconds, the running NestJS server permanently drops its Redis client until an operator manually restarts the backend container, degrading permission caching, locks, rate limits, and pub/sub coordination.
- **Expected behavior**: Bounded exponential backoff (e.g., `Math.min(times * 250, 5000)` ms) that keeps retrying indefinitely (while marking `/health/ready` degraded/down cleanly until reconnected).
- **Affected roles**: All tenants platform-wide during transient Redis blips.
- **Required conditions**: Redis restarts or temporarily drops connection for >3 fast retry cycles.
- **Business impact**: Silent cache divergence across workers, failure of Redis-backed throttling/pub-sub/locks until manual service restart.
- **Security impact**: Availability degradation; stale authorization cache or weakened rate-limit coordination.
- **Founder explanation**: If the Redis cache server restarts for just a few seconds, the backend gives up trying to reconnect after 3 tries and stays disconnected until someone manually restarts the backend.
- **Safe local verification procedure**: Unit test `RedisService`'s `retryStrategy(4)` and `retryStrategy(100)` return values in Jest and assert a bounded non-null backoff delay.
- **Recommended fix**: Return `Math.min(times * 200, 5000)` from `retryStrategy` (never `null`), wire reconnection event logging, and track Redis connection readiness in `HealthController` `/health/ready`.
- **Regression tests required**: Unit test validating `retryStrategy(1..50)` returns positive bounded delays without terminating reconnection.
- **Dependencies**: Coordinates with `PHX-034` (`HealthController` readiness checks).
- **Previously reported**: Yes (`AUD-07` in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

## 3. Infrastructure & Application Bottlenecks

- **60 Millisecond Throttle Collapse (`PHX-012`, P0)**: `app.config.ts:17`, `app.module.ts:79`, `env.validation.ts:60`, and `.env.example:18` treat `@nestjs/throttler` v5 `ttl` as seconds (`60`) when `@nestjs/throttler@^5.1.2` requires **milliseconds** (`60000`). Rate-limit buckets reset every **0.06 seconds**, leaving brute-force auth, expensive analytics reports, search queries, and AI calls functionally unthrottled under concurrency.
- **Payslip `P2002` Collision (`PHX-024`, P0)**: `HrmsPayslip @@unique([workspaceId, payslipNumber])` collides on re-runs/off-cycle runs (`PS-${periodKey}-${employeeCode}`).
- **Precision Drift Columns (`PHX-028`, P2 & `PHX-031`, P2)**: `16` Attendance/HRMS `Float` columns plus `::float8` in `ai-billing.service.ts:813`.

---

## 4. Scalability Assessment Across Growth Scenarios (§23)

*Methodology Note: All throughput and saturation characteristics below are **architectural estimates** grounded in static inspection of `backend/compose.yaml`, `schema.prisma`, `redis.service.ts`, and `app.config.ts` — **no production benchmarks or synthetic load tests were executed during this read-only audit.***

| Scenario | Primary Architectural Failure Point (Estimated) | Root Evidence in Codebase |
|---|---|---|
| **100 Orgs / ~1k Users** | Unthrottled heavy report/AI bursts + occasional `LocationPoint`/payroll lock waits if Redis restarts | `PHX-012` (60ms TTL), `PHX-032` (Redis 3-retry quit), single VPS host (`backend/compose.yaml`) |
| **500 Orgs / ~10k Users** | Kanban/workload/report queries degrade as `Task`/`LocationPoint`/`ProjectMember` lack composite leading FK indexes; Socket.IO & in-process cron workers share single API process | `PHX-033` (`787` missing FK indexes), single-container deployment in `deploy-backend.sh` |
| **1,000–10,000 Orgs / 10k Concurrent / 100k Employees / Millions of Rows** | PostgreSQL CPU/IOPS exhaustion on unindexed task/attendance scans & single-instance PG bottleneck; single-node NestJS process memory/event-loop saturation across API + HTTP + WebSocket + background interval loops | `PHX-033`, `PHX-034` (API+DB+Redis+workers co-located on 1 VPS without read replicas, pgBouncer, or dedicated worker tier) |

### Required Load Tests Before High-Scale Enterprise Onboarding
1. **Indexed vs Unindexed Read Stress**: `k6`/`Artillery` read benchmark simulating 10k concurrent workspace board, global search, and workload requests against a seeded PostgreSQL instance containing 2M `Task` rows and 5M `LocationPoint` rows.
2. **Batch Write Contention**: Concurrent check-in burst (5,000 employees clocking in at 09:00 AM across shifts) validating `runWithEmployeeLock`, PostgreSQL connection pool exhaustion limits, and Redis cache failover recovery (`PHX-032`).
3. **Payroll Batch Finalization**: Timing + memory profile of `HrmsPayrollRunsService.finalizeRun` over 10,000 employees per run.

---

# 16 — Web Frontend Functional Audit

> **Audit Scope**: Next.js web application (`web-frontend/`): `120` `page.tsx` routes (`164` page/layout files), access control & workspace state (`WorkspaceContext`, `RouteAccessGate`, `route-access.ts`), navigation (`Sidebar`, `MobileNav`, `CommandPalette`, `navigation-registry.ts`, `navigation-fallback.ts`), API client (`lib/api/client.ts` vs `lib/api-client.ts`), domain panels (`AdjustmentLedgerPanel`, `ImportWizardPanel`, `TaskDetailDrawer`, `billing`, `attendance`), build/deployment configs (`open-next.config.ts`, `wrangler.jsonc`, `next.config.js`), TypeScript check, and unit tests.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-035`, `PHX-037`, `PHX-038`.

---

## 1. Automated Verification Results (Observed Directly)

| Check | Command | Result | Exact Details |
|---|---|---|---|
| **Web Unit Tests** | `npm test` | **PASS** | `317` passed, `0` failed, `0` skipped across `70` suites (`5001.9ms`) |
| **Web TypeScript** | `npx tsc --noEmit` | **FAIL** | **`10` TS2307 errors across `5` files** (`open-next.config.ts:4`, `.next/types/...`, `.next-location-qa/types/...`, `.next-notif-qa/types/...`, `private/tmp/...`) |

---

## 2. Architecture, Routing & Access-Control Consistency

Verified strengths in Web source:
- **In-Memory Token + HttpOnly Refresh Security**: `web-frontend/src/lib/api/client.ts:71-85` holds JWT access tokens solely in JS memory (`accessToken`) rather than leaking persistent bearer tokens into `localStorage`, backed by HttpOnly cookie refresh coordination.
- **Unified Route Gate (`route-access.ts:1-282`, `RouteAccessGate.tsx:1-86`, `WorkspaceContext.tsx:140-240,600-697`)**: Routes declare permissions consistently in `route-access.ts`, gated cleanly with loading suppression so restricted screens do not flash unauthorized content before permission hydration completes.
- **Navigation Sync (`AppShell.tsx:1-197`, `Sidebar.tsx`, `MobileNav.tsx`, `CommandPalette.tsx`, `navigation-registry.ts`)**: Top-level navigation integrates registry-driven filtering and personal billing access (`billing/page.tsx`, `PersonalBilling.tsx`).

However, **functional breakage (`401` file downloads), build/dependency skew (`10` TypeScript errors), dead modules, and heavy component bloat** undermine production web quality.

---

## 3. Detailed Web Findings

### PHX-035 (Web Scope) — Attendance CSV export & import template download fail with `401` via stale `localStorage.getItem('token')`
- **File & Lines**: `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx:51`, `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx:161`
- **Summary**: Both UI controls bypass `src/lib/api/client.ts` and invoke `fetch` with `localStorage.getItem('token')`, which is always `null`/empty because `client.ts:71-85` uses memory-only `accessToken`. Export & template download buttons therefore return `401 Unauthorized` in the Web app (full details in Report `07`).

---

### PHX-037 (Web Scope) — Web dependency/Cloudflare build drift (`10` TS errors), dead `api-client.ts`, `TaskDetailDrawer` `3,787`L monolith & `alert()` dialogs, dual reporting UI
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source + Verified by `npx tsc --noEmit` failure
- **Module**: Web Frontend Platform & Tasks/Reports UI
- **Affected platform**: Web Frontend
- **Exact file path**: `web-frontend/package.json`, `web-frontend/open-next.config.ts`, `web-frontend/wrangler.jsonc`, `web-frontend/src/lib/api-client.ts`, `web-frontend/src/components/tasks/TaskDetailDrawer.tsx`, stale `.next*` typegen directories
- **Exact line numbers**: `open-next.config.ts:4-5`; `src/lib/api-client.ts:1-111` (`0` callers); `TaskDetailDrawer.tsx` (`3,787` lines, `:725-825` inspected + `6` `alert()` calls)
- **Root cause**:
  1. `web-frontend/package.json` targets `next ^16.5.1` and `react ^19.3.1`, whereas installed `web-frontend/node_modules` resolves `next 14.2.35` / `react 18.3.1` and omits `@opennextjs/cloudflare` completely, causing `npx tsc --noEmit` to fail (`10` TS2307 errors across `5` files, including stale `.next-location-qa`, `.next-notif-qa`, and `private/tmp/...` typegen artifacts left in the tree).
  2. Dead legacy file `web-frontend/src/lib/api-client.ts` (`111` lines) sits alongside live `src/lib/api/client.ts` with `0` active callers.
  3. `TaskDetailDrawer.tsx` has grown into a `3,787`-line monolithic component and invokes `6` blocking browser `window.alert()` dialogs instead of unified toast/inline RFC problem feedback.
  4. Dual reporting UI & API surfaces coexist (Reports vs Analytics/Productivity Views).
- **Current behavior**: `tsc --noEmit` exits non-zero out of the box on a clean check, Cloudflare OpenNext config cannot compile (`@opennextjs/cloudflare` missing), installed `node_modules` is two major React/Next versions behind `package.json`, and core task detail interactions trigger jarring native `alert()` popups.
- **Expected behavior**: Installed packages, `tsconfig.json` excludes, and `package.json` dependencies must align strictly with zero TypeScript errors; legacy `api-client.ts` removed; `TaskDetailDrawer` decomposed into modular subcomponents with accessible inline/toast error states; reporting consolidated.
- **Affected roles**: All Web users (Tasks UI blockers/alerts) & Engineering/Release pipelines (`tsc`/Cloudflare deploy failure).
- **Required conditions**: Running `npx tsc --noEmit` or Cloudflare OpenNext deploy, or opening validation errors inside Task Detail Drawer.
- **Business impact**: Broken Cloudflare deployment configuration, CI typecheck failure, high frontend maintenance drag, and unprofessional blocking browser `alert()` UX in enterprise SaaS.
- **Security impact**: Dependency skew increases risk of build-time/runtime incompatibility between React 18 installed trees and Next 16/React 19 code assumptions.
- **Founder explanation**: The Web app fails its TypeScript build check with 10 errors (missing Cloudflare adapters and leftover QA temp files), runs on mismatched Next 14 vs package.json Next 16 dependencies, has an unused duplicate API client, and uses crude browser `alert()` popup boxes inside the giant Task Detail screen.
- **Safe local verification procedure**: Run `cd web-frontend && npx tsc --noEmit` (observes `10 errors in 5 files`) and check installed `node_modules/next/package.json` vs `web-frontend/package.json`.
- **Recommended fix**: Synchronize `package-lock.json` / dependencies (`npm ci` vs verified Next target), either install approved OpenNext dependencies or clean stale Cloudflare/QA `.next-*`/`private/` typegen artifacts from tsconfig/tree, delete unused `src/lib/api-client.ts`, and split `TaskDetailDrawer.tsx` while replacing all `alert()` calls with the design system's notification/error banner.
- **Regression tests required**: CI step asserting clean `npx tsc --noEmit` with 0 errors and lint rule forbidding `alert(` in `web-frontend/src/`.
- **Dependencies**: None (`open-next` alignment requires founder/platform decision on Cloudflare Pages/Workers vs Docker Next deployment — Report `26`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source + `npx tsc --noEmit` failure verified directly.

---

### PHX-038 (Web Navigation Bloat Scope) — Fallback navigation overload (`40+` items in `12` groups)
- **File & Lines**: `web-frontend/src/lib/navigation/navigation-fallback.ts:1-100`
- **Summary**: When fallback navigation renders or for full-permission Owners/Admins, `navigation-fallback.ts` surfaces `40+` navigation links split across `12` distinct groups, overwhelming first-time onboarding and non-enterprise SMB tenants (examined further with ASCII sketches in Report `19`).

---

## 4. Verification Status Summary
- `web-frontend` Jest/Node tests: **317 / 317 passed** (`70` suites, `0` failed, `0` skipped).
- `web-frontend` TypeScript (`npx tsc --noEmit`): **FAIL (10 errors in 5 files)**.
- Functional `401` confirmed in Attendance CSV export/template downloads (`PHX-035`).

---

# 17 — Mobile Application and Native Readiness

> **Audit Scope**: React Native (`mobile-frontend/`) architecture (`428` source files, `88` `*Screen*.tsx` + `6` root screens, `15` Kotlin native files, `3` Swift native files), secure credential storage, offline queues & sync engine, push notifications, QR scanner, background GPS, Expo config plugin, static checks, and real-device build readiness (`§26`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-036`, `PHX-038`.

---

## 1. Automated Verification Results (Observed Directly)

| Check | Command | Result | Exact Details |
|---|---|---|---|
| **Mobile TypeScript** | `npm run typecheck` | **PASS** | `0` TypeScript errors |
| **Permission Key Drift** | `npm run check:permissions-drift` | **PASS** | `320` permission keys synchronized cleanly |
| **OpenAPI Drift** | `npm run check:api-drift` | **PASS** | Mobile generated API types match OpenAPI spec |
| **iOS Swift Parse** | `swiftc -parse ios/AtmpNative/*.swift` | **PASS** | All `3` Swift native files parse cleanly |
| **Expo Plugin Syntax** | `node -c plugins/withAtmpNative.js` | **PASS** | Valid Node syntax |
| **Mobile Jest Suite** | `npm test` | **PASS (WITH SKIPS)** | **`90` suites passed (`1,383` tests), `12` suites skipped (`72` tests)** out of `102` suites (`1,455` total tests) |
| **Mobile ESLint** | `npx eslint src tests` | **FAIL** | **`890` problems (`2` errors, `888` warnings)** — `import/order` errors in `AttendanceHomeScreen.tsx:66` & `attendance-security.test.ts:4` |
| **Native Device / Binary Build** | Physical APK/IPA / Device Run | **NOT VERIFIED** | Zero Android APK/AAB or iOS IPA builds or physical device test runs verified |

---

## 2. Capability-by-Capability Native Readiness Matrix

Using the strict classification required by `§26`:

| Capability | Source Files Inspected | Actual State | Blocking Evidence |
|---|---|---|---|
| **Secure Token Storage** | `CredentialVault.ts:1-100` | **Implemented in source — Device unverified** | Uses hardware/secure storage abstraction in TS; native keystore fallback/persistence untested on device |
| **Authentication & Workspace Switch** | `TenantNavigator.tsx:1-100`, `syncEngine.ts` | **Implemented in source — Device unverified** | Jest unit suites pass; live device cold-start/background restore unverified |
| **Push Notifications (Android FCM)** | `AtmpPushModule.kt:64-81`, `pushAdapter.ts:1-153`, `pushRegistration.ts:1-150` | **BLOCKED BY DEPENDENCY / INCOMPLETE** | `AtmpPushModule.kt` lacks Firebase Messaging (`PROPOSED` SDK under `AGENTS.md`); tokens/events not delivered natively |
| **Push Notifications (iOS APNs vs Backend)** | `AtmpPlatformModules.swift:222-230`, `push-transport.service.ts:257-265` | **BROKEN PROTOCOL MISMATCH** | Swift emits raw `'APNS'` device token, whereas backend rejects non-FCM (`APNS_DIRECT_NOT_SUPPORTED`) |
| **QR Attendance Scanner (Android)** | `AtmpQrScannerModule.kt:46-55` | **BLOCKED BY DEPENDENCY / INCOMPLETE** | CameraX / ML Kit barcode dependencies missing (`PROPOSED` under `AGENTS.md`) |
| **Background Location & GPS** | `AtmpLocationService.kt:1-100`, `AndroidManifest.xml:1-70`, `withAtmpNative.js:1-203` | **Implemented in source — Device unverified** | Manifest + Android foreground service present, `swiftc`/`node -c` pass; real OS background/battery-kill behavior unverified |
| **Offline Sync Engine & Replay** | `syncEngine.ts:1-200`, `locationOfflineService.ts:1-56` | **Implemented in source — Device unverified** | Offline unit suites pass in mocked runtime; encrypted DB persistence/conflict replay on real radio drop unverified |
| **Voice Recording / Camera / PDF / File Picker** | Feature screens & `native-platform-readiness.test.ts` | **Implemented in source — Device unverified** | Contract/unit tests run in Node/Jest mocks only (`0` native runtime checks) |

---

## 3. Detailed Mobile Findings

### PHX-036 — Mobile native release blockers: Android FCM & QR ML Kit missing (`PROPOSED`), iOS `'APNS'` token rejected by backend, zero device builds
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Mobile Native Plugins & Push Transport (`mobile-frontend` + `backend`)
- **Affected platform**: Mobile (Android & iOS) + Backend Push Transport
- **Exact file path**: `mobile-frontend/android/.../AtmpPushModule.kt`, `mobile-frontend/android/.../AtmpQrScannerModule.kt`, `mobile-frontend/ios/AtmpNative/AtmpPlatformModules.swift`, `backend/src/modules/notifications/push-transport.service.ts`
- **Exact line numbers**: `AtmpPushModule.kt:64-81`; `AtmpQrScannerModule.kt:46-55`; `AtmpPlatformModules.swift:222-230`; `push-transport.service.ts:257-265`
- **Relevant function or component**: Native bridge modules (`AtmpPushModule`, `AtmpQrScannerModule`, `AtmpPlatformModules`) & backend `PushTransportService`
- **Root cause**:
  1. Native Android FCM push and CameraX/ML Kit QR scanner implementations remain unlinked / stubbed pending owner dependency approval (`AGENTS.md` §3 `PROPOSED` rule).
  2. Native iOS module (`AtmpPlatformModules.swift:222-230`) obtains and emits a raw Apple `'APNS'` device token, whereas `backend/src/modules/notifications/push-transport.service.ts:257-265` exclusively supports FCM tokens and rejects direct APNs tokens with `APNS_DIRECT_NOT_SUPPORTED`.
  3. No physical iOS `.ipa` or Android `.apk`/`.aab` build or E2E device test has been executed to verify background GPS, camera/mic permissions, or encrypted storage.
- **Current behavior**: Shipping the mobile codebase as-is yields non-functional Android push notifications, non-functional Android QR attendance scanning, silently rejected iOS push registrations (`APNS_DIRECT_NOT_SUPPORTED`), and unverified native hardware permissions.
- **Expected behavior**: Obtain explicit owner approval for native SDKs (Firebase Messaging on Android+iOS, or dual APNs HTTP/2 transport on backend; CameraX + ML Kit / VisionCamera), align iOS/backend push token transport end-to-end, and execute physical Android & iOS QA test passes before App Store / Play Store release.
- **Affected roles**: Field Workers, Employees receiving mobile task/approval pushes, Staff using QR punch clock-in.
- **Required conditions**: Any real native Android or iOS installation (as opposed to Jest Node mocks or Expo/Web browser previews).
- **Business impact**: Core mobile differentiators (push reminders/approvals, QR punch clock-in, verified field location tracking) will fail or drop notifications on production phones.
- **Security impact**: Unverified native secure storage and permission denial edge cases on real OS versions; failed push alert delivery for critical security/approval notices.
- **Founder explanation**: Three pieces keep the mobile app from being ready for the App Store / Google Play: (1) Android Push and QR scanning still need final library approvals added to the native app, (2) the iPhone code sends Apple push tokens that our backend currently rejects because the backend only speaks Google Firebase FCM, and (3) no real Android or iPhone binary build has been tested on actual phones yet.
- **Safe local verification procedure**: Inspect `AtmpPushModule.kt:64-81`, `AtmpQrScannerModule.kt:46-55`, `AtmpPlatformModules.swift:222-230`, and `push-transport.service.ts:257-265`; verify `native-platform-readiness.test.ts` runs against JS mocks rather than Gradle/Xcode native compilation.
- **Recommended fix**:
  1. Obtain owner approval under `AGENTS.md` §3 for Firebase Messaging (`@react-native-firebase/messaging` or official FCM native SDKs) + ML Kit/CameraX.
  2. Unify iOS token exchange (either Firebase iOS Messaging generating an FCM token on iOS OR implement Apple APNs HTTP/2 provider support inside `PushTransportService`).
  3. Add CI native Android (`./gradlew assembleDebug`) & iOS (`xcodebuild` / EAS) build validation plus physical device smoke suite covering GPS background survival, offline sync recovery, QR scan, push receipt, and mic/camera denial flows.
- **Regression tests required**: Physical device smoke checklist + backend integration test accepting valid push tokens matching mobile's emitted token provider.
- **Dependencies**: Requires Founder/Owner decision on third-party native SDK approval (`AGENTS.md` §3) and APNs vs FCM architecture (Report `26`).
- **Previously reported**: Yes (Mobile native capability blockers — historical audit).
- **Current verification status**: `NOT FIXED` (scaffolding improved in Kotlin/Swift, blockers & iOS/backend mismatch remain).

---

### PHX-038 (Mobile Scope) — Fake Slack advertisement in `featureParityRegistry.ts`, ESLint failure (`2` errors), `12` skipped suites
- **File & Lines**: `mobile-frontend/src/features/parity/featureParityRegistry.ts:331-335` (verified path `featureParityRegistry.ts:331-335`), `mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx:66`, `mobile-frontend/tests/unit/part9/attendance-security.test.ts:4`
- **Details**:
  1. `featureParityRegistry.ts:331-335` lists Slack integration despite Slack being absent from `backend/src/modules/integrations-hub/catalog.ts`.
  2. `npx eslint src tests` fails (`890` problems: `2` `import/order` errors + `888` warnings).
  3. `npm test` skips `12` out of `102` suites (`72` skipped tests out of `1,455`).

---

## 4. Verification Status Summary
- Static TS (`0` errors), Permission drift (`320` keys OK), OpenAPI drift (OK), Swift syntax (`swiftc -parse`), and Expo plugin syntax (`node -c`) all **PASS**.
- ESLint **FAILS** (`2` errors, `888` warnings), Jest **skips `12` suites (`72` tests)**, and **zero native device binaries or hardware QA tests** have run. Mobile is **NOT release-ready for App Store / Play Store distribution** until `PHX-036` is resolved.

---

# 18 — Cross-Platform Feature Parity Matrix

> **Audit Scope**: Systematic comparison across Backend APIs, Web Frontend (`web-frontend/`), and React Native Mobile (`mobile-frontend/`), covering contract consistency, RBAC parity, offline support, native blockers, and daily-workflow friction (`§27`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. Platform Comparison Matrix

*Legend for Completeness: `Full (Src)` = Implemented in source + tested; `Partial` = Missing controls, UX errors, or incomplete parity; `Broken` = Failing operation or blocker; `Native-Blocked` = Blocked on mobile hardware/SDK (`PHX-036`); `Web-Only` / `Backend-Only` = Intentionally or accidentally omitted on another platform.*

| Feature Area | Backend | Web | Mobile | API Contract | Perm Consistency | Offline | Native Req | Functional Status | Blockers / Refs | Recommended Product Behavior |
|---|---|---|---|---|---|---|---|---|---|---|
| **Auth & OTP Login** | Yes (`BLOCKED` OTP vendor) | Yes | Yes | Aligned | Aligned | Session cached | Secure Keystore unverified | **Partial** | OTP docs `BLOCKED` (`AGENTS.md`); `PHX-012`, `PHX-017` | Keep vendor decoupled; fix 60ms throttle (`PHX-012`) & OAuth nonce (`PHX-017`) |
| **Workspace Switching** | Yes | Yes | Yes | Aligned | Aligned | Resets store | None | **Partial** | `PHX-016` stale org perm cache | Invalidate org permission cache on role/membership change |
| **Task Create / Edit / Subtasks** | Yes | Yes | Yes | Aligned | **Mismatch** (`PHX-002`, `PHX-006`) | Queue supported (`Mobile`) | File/Camera/Audio | **Partial / Unsafe** | `PHX-001`, `PHX-002`, `PHX-006`, `PHX-020`, `PHX-021`, `TaskDetailDrawer` `3,787`L | Lock governance fields from assignees; enforce parent subtask read-policy; split Web drawer |
| **Checklists & Proof** | Yes | Yes | Yes | Aligned | Drift (`PHX-023`) | Yes (`Mobile`) | Camera/Media | **Partial** | `PHX-023` non-assignee proof & review queue team leak | Require assignee check regardless of `requiresApproval`; scope review queue |
| **Client Portal & Sign-off** | Yes | Yes | Partial / Web preferred | Aligned | Drift (`PHX-014`) | No | None | **Partial** | `PHX-014` `EXTERNAL_CLIENT` scope gap, `PHX-022` non-terminal replay | Lock `decideApproval` atomically; isolate `EXTERNAL_CLIENT` cleanly |
| **Time Tracking** | Yes | Yes | Yes | Aligned | Drift (`PHX-009`) | Timer queue | Timer reconciliation | **Partial** | `PHX-009` read scope & post-approval edit | Enforce task scope + lock approved entries |
| **Attendance Check-in/Out & Geofence** | Yes | Yes | Yes | Aligned | Aligned | Yes (`syncEngine`) | GPS Background Service | **Unverified on Device** | `PHX-036` zero native device QA; `PHX-028` Float | Run real-device Android/iOS GPS & offline replay tests |
| **QR Attendance Punch** | Yes | Admin QR Display | **Broken / Blocked** | Partial | Aligned | No | **CameraX + ML Kit** | **Native-Blocked** | `PHX-036` (`AtmpQrScannerModule.kt:46-55` `PROPOSED`) | Approve ML Kit / VisionCamera & implement native scanner |
| **Attendance Adjustments CSV Export & Import Template** | Yes | **Broken (`401`)** | N/A (`Web-Only`) | Broken in UI | N/A | No | None | **Broken on Web** | `PHX-035` (`localStorage.getItem('token')`) | Route Web CSV downloads through memory `accessToken` helper |
| **Push Notifications** | Yes (FCM-only) | Browser/In-App | **Broken** | **Mismatch** (iOS APNs rejected) | Aligned | N/A | **FCM Android + iOS alignment** | **Native-Blocked** | `PHX-036` (`AtmpPushModule.kt` unlinked, Swift sends `'APNS'` vs `APNS_DIRECT_NOT_SUPPORTED`) | Standardize iOS+Android on FCM OR add APNs provider on backend |
| **HRMS Self-Service (Payslips / Expenses / Leave)** | Yes | Yes | Yes | Aligned | Aligned (`my-workplace`) | Partial read | Doc/PDF upload | **Partial (Approve Broken)** | `PHX-026` (`decideLinkedApproval` bypass/race in expenses) | Employee viewing solid; fix backend approval engine before launch |
| **Payroll Runs & Retro Adjustments** | Yes | Yes | N/A (`Web-Only` admin) | Aligned | **SoD Broken** (`PHX-025`) | No | None | **Broken / Critical** | `PHX-024` `P2002` payslip crash, `PHX-025` SoD bypass, `PHX-033` cascade | Web-only admin workflow appropriate; critical P0 backend fixes required |
| **Public Careers Portal** | Yes | Yes | N/A (Public Web) | Aligned | Leaks suspended org | No | None | **Partial** | `PHX-027` omits `workspace.status === 'ACTIVE'` | Filter careers portal strictly by `ACTIVE` workspaces |
| **Location Live Tracking & History** | Yes | Yes (Admin Map) | Yes (Field Client) | Aligned | Aligned (`tracking-policy`) | Yes (`locationOfflineService`) | Background GPS | **Unverified / Quota Risk** | `PHX-011` shared Google quota, `PHX-028` orphan purge, `PHX-036` | Per-workspace quota + orphan purge + device validation |
| **AI Assistant & Voice-to-Task** | Yes | Yes | Yes | Aligned | Inherits `PHX-006` | Queued/Online | Mic recording | **Unthrottled Risk** | `PHX-012` 60ms TTL, `PHX-031` float nano math | Restore 60s throttle TTL + Decimal nano math |
| **WhatsApp Integration** | Yes | Setup/Templates | Status/Minimal | **3 split controllers** | `slice(-10)` collision | N/A | None | **Partial** | `PHX-029` `slice(-10)` STOP collision | Consolidate controllers + normalized E.164 lookup |
| **Automation Studio & Quick Rules** | Yes | Yes | Limited / View | Aligned | **Bypass Risk** (`PHX-031`) | No | None | **Partial** | `PHX-031` ignores disabled modules, `PHX-030` DNS-rebinding SSRF | Keep rich canvas Web-only; fix backend runtime gating + SSRF IP pin |
| **Integration Hub (Slack?)** | No Slack | No Slack | **Claims Slack (`featureParityRegistry`)** | **Mismatch** | N/A | N/A | N/A | **False Parity Claim** | `PHX-038` (`featureParityRegistry.ts:331-335`) | Remove phantom Slack claim from mobile parity registry |
| **Departments & Workload** | Yes | Yes | Yes | Aligned | **Leaky** (`PHX-003`, `PHX-004`) | No | None | **Critical Privacy Leak** | `PHX-003`, `PHX-004` expose private projects | Inject project visibility filters into backend aggregators |
| **Reports & Activity Exports** | Yes | Dual systems | Limited | Dual API (`PHX-037`) | Leaky/Formula (`PHX-008`, `PHX-039`) | No | PDF share unverified | **Partial** | `PHX-008`, `PHX-037`, `PHX-039` | Consolidate reporting engine; enforce CSV formula sanitize & `PRIVATE` token check |
| **Billing & Personal Plans** | Yes | Yes | View/Partial | Dual portal (`PHX-037`) | Bypass (`PHX-015` seat) | No | Store/IAP N/A | **Partial** | `PHX-015` seat bypass on suspend/guest, dual portal | Fix backend seat quotas & unify billing portals |

---

## 2. Mobile-vs-Web Daily Workflow Assessment

Are users unnecessarily forced onto Web for daily work?
- **Correctly Web-Only**: Payroll preparation/finalization, Visual Automation Studio canvas, Role Matrix admin configuration, Organization Billing checkout, and Bulk CSV Attendance Imports belong on desktop browsers (`Web-Only` is appropriate).
- **Daily Field/Manager Workflows Blocked or Degraded on Mobile**:
  1. **QR Punch Clock-In (`PHX-036`)**: Field/office staff expected to scan workplace QR codes on mobile cannot use native CameraX/ML Kit scanning today.
  2. **Push-Driven Approvals & Task Alerts (`PHX-036`)**: Both Android (unlinked FCM) and iOS (APNs token mismatch against FCM backend) prevent reliable push notifications on real mobile devices, forcing managers back to desktop polling.
  3. **Web CSV Operations (`PHX-035`)**: Even on desktop Web, HR/Attendance managers hitting CSV Export (`AdjustmentLedgerPanel`) or Import Template Download (`ImportWizardPanel`) hit `401 Unauthorized` today.

---

## 3. Parity Summary
While permission key drift (`check:permissions-drift` `320` keys) and OpenAPI type drift (`check:api-drift`) are commendably clean in automated scripts, **runtime feature parity fails on Push Notifications, QR Scanning, False Slack Registry Advertising, Attendance CSV Web Downloads, and Backend RBAC enforcement across aggregators**.

---

# 19 — UI/UX and Product Simplicity Audit

> **Audit Scope**: Navigation architecture (`navigation-fallback.ts`, `Sidebar.tsx`, `MobileNav.tsx`, `CommandPalette.tsx`, `AppShell.tsx`), Web form/drawer density (`TaskDetailDrawer.tsx`), error feedback (`http-exception.filter.ts`, browser `alert()` dialogs), dual feature surfaces (`Reports` vs `Analytics`, `portal.service.ts` vs `modular-portal.service.ts`), Mobile navigation (`TenantNavigator`), developer-leakage terminology, and ASCII UX redesign sketches (`§28`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: `PHX-035`, `PHX-037`, `PHX-038`.

---

## 1. Executive UI/UX Critique

Intellix.Bot suffers from **"enterprise feature sprawl ahead of progressive disclosure."** Rather than guiding a standard employee cleanly toward today's tasks, check-in, and approvals — or guiding a new small-business owner cleanly through initial setup — the UI surfaces administrative complexity all at once:

1. **Navigation Overload (`navigation-fallback.ts:1-100`) — `40+` Links Across `12` Groups**:
   For full-access Owners/Admins or fallback rendering, the left sidebar dumps 12 top-level taxonomy groups and 40+ items simultaneously (`PHX-038`). Small-team owners immediately confront Payroll, Location Intelligence, Integration Hub, Automation Studio, Ideas, Workload, Capacity, Custom Fields, and Multiple Report Engines on Day 1.
2. **`3,787`-Line Monolith Drawer & Raw Browser `alert()` Popups (`TaskDetailDrawer.tsx`)**:
   Opening a task opens an overly dense `3,787`-line component packing details, assignments, approvals, proofs, time tracking, subtasks, dependencies, and history into one UI surface — and uses **`6` native `window.alert()` calls** for errors (`PHX-037`).
3. **Dual Reporting Engines (`PHX-037`)**:
   Users face overlapping reporting/analytics surfaces (`Reports` + `ProductivityViews` vs `Analytics`) without a single clear entry point for "Team & Workspace Reports".
4. **Silent/Inconsistent API Error Surfaces (`PHX-038` / `AUD-10` & `PHX-035`)**:
   Backend errors do not consistently return clean RFC 7807 Problem Details envelopes (`http-exception.filter.ts`), while Attendance CSV downloads fail silently/cryptically with `401` due to `localStorage.getItem('token')` (`PHX-035`).
5. **False Parity Claims on Mobile (`featureParityRegistry.ts:331-335`)**:
   Mobile parity registry continues referencing non-existent Slack support (`PHX-038`).

---

## 2. ASCII Sketches: Current UX vs Recommended UX (§28)

### Sketch A — Primary Navigation Sidebar (Current Overload vs Progressive Workspace Focus)

```text
CURRENT (navigation-fallback.ts: 12 groups, 40+ links):       RECOMMENDED (Role + Module Progressive Disclosure):
+------------------------------------+                       +------------------------------------+
| [Search / Command Palette]         |                       | [Acme Corp v]  [Cmd+K Search]      |
| 1. Core: Home, Inbox, My Tasks...  |                       |                                    |
| 2. Projects: All, Templates, ...   |                       | HOME                               |
| 3. Workforce: Directory, Dept...   |                       |  > My Day (Tasks + Punch + Inbox)  |
| 4. Attendance: Today, Regularize...|                       |  > Projects                        |
| 5. Leave & Shifts: Roster, Holid...|                       |                                    |
| 6. Payroll: Runs, Retro, Payslip...|                       | OPERATIONS (when enabled)          |
| 7. Field & Location: Live Map, ... |                       |  > Attendance & Field              |
| 8. Approvals & Governance: ...     |                       |  > Team & Workload                 |
| 9. Analytics & Reports (Engine A)  |                       |  > Approvals (Badge: 3)            |
|10. Productivity Views (Engine B)   |                       |                                    |
|11. AI & Automations & Integrations |                       | INSIGHTS & WORKSPACE               |
|12. Settings, Roles, Billing, Sup...|                       |  > Reports (Unified)               |
+------------------------------------+                       |  > Automations & AI                |
Problem: 12 groups overwhelm users;                          |  > Settings & Billing [Gear]       |
duplicate reporting & unused modules                         +------------------------------------+
crowd daily employee workflows.                              Improvement: <= 3-4 primary groups;
                                                             secondary tools in scoped sub-tabs.
```

### Sketch B — Task Detail Experience (Current `3,787`L Drawer + `alert()` vs Tabbed Structured Sheet)

```text
CURRENT (TaskDetailDrawer.tsx: 3,787 lines):                 RECOMMENDED (Structured Sheet + Inline Banner):
+------------------------------------------+                 +------------------------------------------+
| Task Title                  [Complete]   |                 | [Project / Parent Breadcrumb]       [X]  |
| Metadata + Priority + Dates + Assignee   |                 | Task Title             [Status: In Prog] |
| Governance Toggles (editable by user!)   | <-- SECURITY    +------------------------------------------+
| Subtasks + Checklists + Dependencies     |     FLAW        | [!Banner: Completion requires site GPS   |
| Time Tracking + Proof + Location + Docs  |   (PHX-021)     |    and 1 photo — cannot self-disable]    |
| Comments + Activity + Custom Fields      |                 +------------------------------------------+
+------------------------------------------+                 | Tabs: [Overview] [Checklist & Proof (2)] |
       | (User clicks action w/ error)                       |       [Subtasks] [Time] [Activity]       |
       v                                                     +------------------------------------------+
  +--------------------------------+                         | Tab Content (Focused, paginated, clean   |
  | [Browser Alert Box]       [OK] | <-- PHX-037             | inline error messages via RFC 7807)      |
  | "Something went wrong..."      |     6x alert()          +------------------------------------------+
  +--------------------------------+
```

### Sketch C — Attendance Admin Export & Import (Current `401` Dead-End vs Authenticated Feedback)

```text
CURRENT (AdjustmentLedgerPanel / ImportWizardPanel):         RECOMMENDED (api/client.ts Authenticated Blob):
+------------------------------------------+                 +------------------------------------------+
| [Export CSV]   [Download Import Sample]  |                 | [Export CSV]   [Download Import Sample]  |
+------------------------------------------+                 +------------------------------------------+
       | Calls fetch() + localStorage('token')                      | Uses memory accessToken + refresh
       v (token is empty -> Bearer null)                            v
  [401 Unauthorized — Broken Download!]                        [Downloads valid CSV w/ sanitized cells]
```

---

## 3. Simplification & Deprecation Priorities

| Area | Candidate for Simplification / Consolidation | User Value Impact |
|---|---|---|
| **Reporting (`Reports` + `ProductivityViews` vs `Analytics`)** | Merge into one canonical Reports hub with clean Saved/Shared tabs | Eliminates confusion & fixes `PHX-039` token leak once |
| **Billing (`portal.service.ts` vs `modular-portal.service.ts`)** | Unify into single subscription/wallet API contract | Reduces UI divergence & edge-case bugs |
| **Navigation Fallback (`navigation-fallback.ts`)** | Collapse 12 groups into 3 persona-aligned sections + "More Apps" | Cuts Day-1 cognitive load for employees & SMB owners |
| **Task Drawer (`TaskDetailDrawer.tsx`)** | Split into lazy tabs + accessible inline error banners (zero `alert()`) | Faster rendering, cleaner mental model, mobile/desktop alignment |
| **Mobile `featureParityRegistry.ts`** | Remove unimplemented Slack reference (`PHX-038`) | Honest product expectations |

---

# 20 — End-to-End User Journeys and Edge Cases

> **Audit Scope**: End-to-end walkthrough of Business Scenarios A–J (`§29`) and all 24 chaos/edge-case scenarios (`§30`) mapped directly to observed code paths and verified defects.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. End-to-End Business Simulations (Scenarios A–J)

### Scenario Flow Overview (Mermaid)
```mermaid
flowchart LR
  S1["A: Owner Setup"] -->|"Seat cap bypass PHX-015"| R1["Revenue/RBAC Risk"]
  S2["B: Standard Employee"] -->|"Task update disables proof PHX-021"| R2["Compliance Bypass"]
  S3["C: Manager"] -->|"Workload/Dept leak PHX-003/004 + Checklist PHX-023"| R3["Privacy & Scope Leak"]
  S4["D: Field Worker"] -->|"Mobile QR/Push blocked PHX-036 + GPS unverified"| R4["Hardware Blocker"]
  S5["E: HR Admin"] -->|"Export 401 PHX-035 + Recruit/Exit SoD PHX-027"| R5["Broken Web & SoD Gap"]
  S6["F: Payroll Manager"] -->|"P2002 Payslip Crash PHX-024 + Retro SoD PHX-025"| R6["Payroll Blocker/Fraud"]
  S7["G: External Client"] -->|"Search null-list leak PHX-007 + Replay PHX-022"| R7["External Data Leak"]
  S8["H: WhatsApp User"] -->|"STOP slice(-10) PHX-029 + 60ms Throttle PHX-012"| R8["Cross-Country Opt-Out"]
  S9["I: Automation Admin"] -->|"Disabled module still runs PHX-031 + SSRF TOCTOU PHX-030"| R9["Ghost Automations"]
  S10["J: Personal Workspace"] -->|"Template delete IDOR PHX-010 + AI Float PHX-031"| R10["Privacy & Ledger Drift"]
```

### Detailed Walkthrough by Persona

- **Scenario A — Company Owner (Register, Create Workspace, Billing, Enable Modules, Invite, Roles, Reports)**:
  - *Working*: Registration/login works cleanly; workspace switcher and billing portal render cleanly on Web (`billing/page.tsx`).
  - *Broken / Risks*: Brute-force OTP/login protection is crippled by 60 ms throttle TTL (`PHX-012`); seat caps can be bypassed via `convertGuestToMember` or `reactivateMember` (`PHX-015`); role resets/custom edits lack org-level permission cache eviction (`PHX-013`, `PHX-016`); owner/report shares with old `shareToken` survive toggling a report to `PRIVATE` (`PHX-039`); CSV activity exports omit formula escaping (`PHX-008`).
- **Scenario B — Standard Employee (Join, Check In, Tasks, Proof, Leave, Payslips, Check Out)**:
  - *Working*: Check-in/out serialized per employee via `runWithEmployeeLock` (`attendance.service.ts:480-540`); personal payslips safely bound to session identity (`my-workplace.service.ts:1350-1430`).
  - *Broken / Risks*: Employee can turn off mandatory photo/GPS/client approval via `updateTask` (`PHX-021`) or duplicate tasks to skip creation approval gates (`PHX-020`); another employee can attach proofs on `!requiresApproval` checklists (`PHX-023`); Web Task drawer triggers raw browser `alert()` dialogs (`PHX-037`).
- **Scenario C — Manager (Assign Tasks, Workload, Approve Requests, Missing Punches, Team Reports)**:
  - *Broken / Risks*: Department & Workload views expose `PRIVATE`/`RESTRICTED` project tasks (`PHX-003`, `PHX-004`); `listReviewQueue` leaks other teams (`PHX-023`); manager can mutate/see task time entries without full privacy/immutability (`PHX-009`); expense/benefit approvals suffer from bypass/concurrency races (`PHX-026`); mobile approval push alerts fail (`PHX-036`).
- **Scenario D — Field Employee (Mobile GPS Attendance, Location Tasks, Evidence, Offline Sync)**:
  - *Broken / Risks*: Android QR scanning blocked on missing ML Kit SDK (`PHX-036`); Android/iOS push broken (`PHX-036`); background GPS and offline punch conflict resolution have **zero verified native device builds** (`PHX-036`); employee can strip geofence requirements on assigned tasks via API (`PHX-021`).
- **Scenario E — HR Administrator (Onboarding, Shifts, Leave, Recruitment, Offboarding)**:
  - *Broken / Risks*: Web Attendance Adjustment CSV Export and Import Template Download fail with `401` (`PHX-035`); scoped HR document writes omit employee visibility checks (`PHX-005`); recruitment requisitions/offers and offboarding exits allow self-approval and omit state/approval enforcement (`PHX-027`); suspended workspaces leave public career portals live (`PHX-027`).
- **Scenario F — Payroll Manager (Attendance Review, Finalize Runs, Retro, Payslips, Reversal)**:
  - *Broken / Risks*: **Hard operational blocker (`PHX-024`, P0)**: Running a second/off-cycle or post-reversal payroll run in the same month crashes with Prisma `P2002` on `payslipNumber`; single preparer can self-approve retro adjustments or auto-finalize reversals (`PHX-025`, P0); 16 `Float` day/allowance columns risk rounding drift (`PHX-028`); `onDelete: Cascade` threatens payroll history if Employee/Workspace deleted (`PHX-033`).
- **Scenario G — External Client (Invite, Shared Projects, Deliverables, Approvals)**:
  - *Broken / Risks*: `EXTERNAL_CLIENT` missing from `restricted-scope.service.ts` (`PHX-014`); workspace search leaks `projectId: null` lists and internal attachments (`PHX-007`); direct subtask ID leaks private parent projects (`PHX-002`); client deliverable sign-off can be replayed without terminal lock (`PHX-022`).
- **Scenario H — WhatsApp User (Voice/Text Task, Assign, Status, Notifications, Opt-out)**:
  - *Broken / Risks*: International `STOP`/`START` opt-out resolves by 10-digit suffix (`slice(-10)`), colliding across countries (`PHX-029`); fragmented 3-controller webhook routing (`PHX-029`); 60 ms throttle allows WhatsApp webhook/chat floods (`PHX-012`); Meta Cloud template window policy requires external live doc validation.
- **Scenario I — Automation Administrator (Publish Workflow, Events, History, Webhooks)**:
  - *Broken / Risks*: Active rules continue firing after workspace modules are disabled (`PHX-031`); outbound webhook `guardedFetch` omits IP pinning after DNS check (`PHX-030`) and degrades under default dev `NODE_ENV` (`PHX-018`); unthrottled webhook bursts (`PHX-012`).
- **Scenario J — Personal Workspace User (Personal Tasks, Templates, AI, Billing)**:
  - *Working*: Personal billing routes cleanly without admin perms (`PersonalBilling.tsx`, `portal.service.ts`).
  - *Broken / Risks*: Personal task templates lack creator ownership enforcement on deletion (`PHX-010`); AI nano-dollar billing passes through float math (`PHX-031`) and `AiCreditEntry` carries `onDelete: Cascade` (`PHX-033`).

---

## 2. Chaos & Edge-Case Matrix (§30 — 24 Scenarios Audited)

| # | Chaos / Edge Scenario | Actual Observed Codebase Behavior | Finding ID / Risk |
|---|---|---|---|
| 1 | Two managers approve same request simultaneously | Protected in attendance (`runWithEmployeeLock`); **BROKEN/RACES** in Expenses/Benefits (`PHX-026`) & Client Portal sign-off (`PHX-022`) | `PHX-022`, `PHX-026` |
| 2 | Employee changes workspace during active API request | Header/route `workspaceId` checked per request on backend; Web `QueryCache` clears on switch (verified by `QueryCache` unit test), though org role permission cache lacks org-wide invalidation | `PHX-016` |
| 3 | User loses permissions while page remains open | Backend rejects subsequent API calls (except org-level cache staleness `PHX-016`); Web UI shows stale controls until route refresh or 403 | `PHX-013`, `PHX-016` |
| 4 | Employee terminated while tasks remain assigned | Membership deactivation/suspension revokes workspace access; historical `createdBy` permanent project override persists on `RESTRICTED` projects (`PHX-019`) and employee exit lacks SoD/scope checks | `PHX-019`, `PHX-027` |
| 5 | Project becomes private after tasks are created | List visibility filters update, **BUT** tasks remain exposed via Departments (`PHX-003`), Workload (`PHX-004`), and direct Subtask IDs (`PHX-002`) | `PHX-002`, `PHX-003`, `PHX-004` |
| 6 | User belongs to multiple workspaces | Workspace isolation strong across most modules; **BROKEN** in `duplicateTask` (`targetTaskListId` cross-workspace IDOR), task relation FKs, and global Google Maps quota | `PHX-001`, `PHX-006`, `PHX-011` |
| 7 | Subscription expires during an operation | Entitlement guards block gated routes, **EXCEPT** active automations still execute for disabled modules (`PHX-031`), and seat caps bypass on `reactivateMember`/`convertGuestToMember` (`PHX-015`) | `PHX-015`, `PHX-031` |
| 8 | Webhook delivered repeatedly (replay) | WhatsApp inbound uses message-id patterns where implemented, but webhook ingestion is split across 3 controllers (`PHX-029`); client portal approval replayable (`PHX-022`) | `PHX-022`, `PHX-029` |
| 9 | Payment event arrives out of order | Razorpay/Stripe gateway handlers in `BillingService` check signature + transaction state transitions (`billing.service.ts:300-564,840-931`); unverified against live gateway webhooks | Needs staging replay test |
| 10 | Scheduled job executes twice | Attendance locks protect punches; Redis disconnect after 3 retries (`PHX-032`) breaks distributed Redis lock coordination between restarts; single-VPS worker assumptions (`PHX-034`) | `PHX-032`, `PHX-034` |
| 11 | Recurring task edited while generated | Generated occurrences use recurrence service; inherits `duplicateTask`/task FK issues (`PHX-006`) if template relations change mid-cycle | `PHX-006` |
| 12 | File upload fails halfway | Storage upload paths fail before metadata commit in R2-only mode; client Web drawer uses raw `alert()` on upload failure (`PHX-037`) | `PHX-037` |
| 13 | Attachment's underlying file deleted | Metadata-to-blob dereference fails gracefully if blob absent (`storage:migrate` / R2 streaming tests pass); `onDelete: Cascade` risks broader data loss (`PHX-033`) | `PHX-033` |
| 14 | Mobile user loses internet during attendance | Offline queue (`syncEngine`, `locationOfflineService`) buffers payload locally in JS layer; **unverified on real mobile device SQLite/radio drop** (`PHX-036`) | `PHX-036` |
| 15 | Device reconnects & sends old punches | Mobile sends queued client timestamp; backend punch validation + payroll lock reconciliation needs physical device soak test (`PHX-036`) | `PHX-036` |
| 16 | Role deleted while users still have role | System role reset & role changes miss org-level permission cache eviction (`PHX-013`, `PHX-016`) | `PHX-013`, `PHX-016` |
| 17 | Module disabled while automation remains active | **CONFIRMED BUG (`PHX-031`)**: `AutomationRuntimeService` (`208-305`) executes active rules without re-checking enabled module status | `PHX-031` |
| 18 | Browser opens outdated application version | Web `package.json` vs `node_modules` mismatch (`Next 16` vs `14`) & stale `.next*` types break clean TypeScript checks (`PHX-037`); no explicit client build-version skew banner verified | `PHX-037` |
| 19 | AI operation contains invalid employee identifiers | Funneling through `TasksService` validates some assignees, **EXCEPT** unvalidated foreign relation IDs (`PHX-006`) remain risky | `PHX-006` |
| 20 | Employee changes timezone during active shift | `AttendanceService` relies on workspace/shift timezone anchors & employee locks; multi-timezone crossing mid-shift requires explicit staging/device timezone suite (`PHX-036`) | Needs E2E TZ test |
| 21 | Realtime event arrives after switching workspace | Socket.IO tenant-verified rooms (`realtime.gateway.ts`); Web `QueryCache` tests verify workspace isolation on clear | Verified via unit test |
| 22 | User submits form repeatedly (double-click) | Attendance uses `runWithEmployeeLock`; Wallet uses atomic debit lock; **BROKEN** in Client Portal `decideApproval` (`PHX-022`), HRMS Expenses (`PHX-026`), Task `CREATION` hold (`PHX-020`), Resend challenge race (`PHX-017`) | `PHX-017`, `PHX-020`, `PHX-022`, `PHX-026` |
| 23 | External integration disconnects during execution | `guardedFetch` lacks DNS-pinned connect (`PHX-030`); `OutboxService` retries failed async deliveries cleanly (`outbox.service.ts:168-270`) | `PHX-030` |
| 24 | Worker crashes after business op before ACK | Transactional `OutboxService` exists to avoid lost side-effects, **HOWEVER** single-VPS compose setup (`PHX-034`) + `PHX-020` non-atomic task hold risk partial states on crash | `PHX-020`, `PHX-034` |

---

# 21 — Infrastructure, Deployment and Reliability

> **Audit Scope**: CI/CD pipelines (`.github/workflows/backend-ci.yml`), Container & Compose topology (`backend/Dockerfile`, `backend/compose.yaml`), Production VPS deployment (`infrastructure/deploy/deploy-backend.sh`), Database backup script (`infrastructure/backup/backup-db.sh`), Health/Readiness probes (`health.controller.ts`), Prisma & Redis resilience (`prisma.service.ts`, `redis.service.ts`), Environment & Secret defaults (`env.validation.ts`, `secret-box.service.ts`), Cloudflare/OpenNext Web deploy (`open-next.config.ts`, `wrangler.jsonc`), and Disaster/Failure-mode analysis (`§24`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-018`, `PHX-032`, `PHX-034`, `PHX-037`.

---

## 1. Infrastructure Inventory & Controls Verified

Inspected files:
- `.github/workflows/backend-ci.yml` (`1-56`)
- `backend/Dockerfile` (`1-64`)
- `backend/compose.yaml` (`1-70`)
- `infrastructure/deploy/deploy-backend.sh` (`1-77`)
- `infrastructure/backup/backup-db.sh` (`1-63`)
- `backend/src/modules/health/health.controller.ts` (`1-113`)
- `backend/src/common/prisma/prisma.service.ts` (`1-47`)
- `backend/src/common/redis/redis.service.ts` (`28-33`)
- `backend/src/config/env.validation.ts` (`25,60,428-470`)
- `web-frontend/open-next.config.ts`, `web-frontend/wrangler.jsonc`, `web-frontend/next.config.js`

Verified good practices:
- **Pre-migration Backup Gate (`deploy-backend.sh`)**: Runs `pg_dump` backup to `/opt/intellixbot/backups/` before executing `prisma migrate deploy` and aborts if the backup fails (preserving live data per `AGENTS.md` §4).
- **Non-Destructive Production Migrations**: Uses `prisma migrate deploy` strictly (no reset/force flags).
- **Split Liveness vs Readiness Endpoints (`health.controller.ts:1-113`)**: Separate `/health/live` and `/health/ready` handlers exist.

Critical Infrastructure & Reliability Defects (`PHX-012`, `PHX-018`, `PHX-032`, `PHX-034`):

---

## 2. Detailed Infrastructure Findings

### PHX-034 — Docker healthcheck probes `/live` instead of `/ready`, deploy script lacks automated rollback, single-VPS SPOF, and CI omits Web/Mobile/PG/Redis (`AUD-09`)
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: DevOps, Docker, CI/CD & VPS Deployment
- **Affected platform**: Infrastructure / Backend / Web / Mobile CI
- **Exact file path**: `backend/Dockerfile`, `backend/compose.yaml`, `infrastructure/deploy/deploy-backend.sh`, `.github/workflows/backend-ci.yml`
- **Exact line numbers**: `Dockerfile:62`; `compose.yaml:1-70`; `deploy-backend.sh:65-72`; `backend-ci.yml:1-56`
- **Relevant function or component**: Container `HEALTHCHECK`, VPS deploy script, GitHub Actions workflow
- **Root cause**:
  1. `Dockerfile:62` executes `HEALTHCHECK` against `/api/v1/health/live` (process alive) instead of `/api/v1/health/ready` (DB/Redis reachable).
  2. `deploy-backend.sh:65-72` rebuilds containers and runs migrations without recording a rollback image tag or automating previous-container restoration if post-deploy health/migration verification fails.
  3. `compose.yaml` co-locates the NestJS API, PostgreSQL, Redis, and background interval jobs on a **single VPS host** (Single Point of Failure).
  4. `.github/workflows/backend-ci.yml:1-56` lacks live PostgreSQL/Redis service containers, does not test `prisma migrate deploy` against a real DB, and omits `web-frontend` (`tsc` fails with `10` errors!) and `mobile-frontend` (`eslint` fails with `2` errors!) CI workflows (`AUD-09`).
- **Current behavior**:
  - Containers report "healthy" in Docker even when PostgreSQL or Redis connectivity is dead.
  - A failed migration or crash-looping build leaves production half-deployed requiring manual SSH rescue.
  - Entire platform depends on one VPS hardware/OS instance.
  - Broken Web TypeScript and Mobile ESLint errors pass silently into the repository without CI blockage.
- **Expected behavior**:
  1. Switch `HEALTHCHECK` (and deploy readiness wait) to `/api/v1/health/ready`.
  2. Capture previous image digest before deploying (`docker tag` previous stable), keep pre-migration DB dump, and automatically restore previous API image if `/health/ready` fails.
  3. Add CI pipelines for `web-frontend` (`tsc` + `npm test` + `next build`), `mobile-frontend` (`eslint` + `typecheck` + `npm test` without silent skipped suites), and `backend` backed by ephemeral Postgres + Redis service containers.
  4. Plan horizontal/managed DB & Redis separation before enterprise customer scale.
- **Affected roles**: All enterprise customers (SLA availability) & DevOps/Engineering team.
- **Required conditions**: Broken migration, container crash, Web/Mobile PRs with type/lint errors, or single-VPS host maintenance/outage.
- **Business impact**: Extended customer downtime during bad deploys or VPS failure; broken frontend builds pushed to main branch undetected.
- **Security impact**: Availability SLA failure & degraded patch-velocity under incident.
- **Founder explanation**: Our automated tests on GitHub skip the Web app, the Mobile app, and real database migrations; Docker says the backend is "healthy" even if the database is down; and if an update breaks mid-deploy, there is no automatic rollback—everything runs on one single server.
- **Safe local verification procedure**: Inspect `Dockerfile:62`, `deploy-backend.sh:65-72`, `compose.yaml`, and `.github/workflows/backend-ci.yml:1-56`; verify absence of web/mobile workflow YAMLs under `.github/workflows/`.
- **Recommended fix**: Update `Dockerfile:62` -> `/api/v1/health/ready`; add image-tag rollback trap in `deploy-backend.sh`; add `.github/workflows/ci.yml` covering Backend (with Postgres 16 + Redis 7 containers & `prisma migrate deploy`), Web (`tsc` + tests), and Mobile (`eslint` + `typecheck` + tests).
- **Regression tests required**: CI dry-run verification + staging chaos drill killing DB/Redis to confirm Docker flips `unhealthy`.
- **Dependencies**: Resolve `PHX-037` (`10` Web TS errors) and `PHX-038` (`2` Mobile ESLint errors) so newly enabled CI checks pass immediately.
- **Previously reported**: Yes (`AUD-09` CI/CD gap in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

### Linked Cross-Cutting Infrastructure Findings
- **`PHX-012` (P0)**: Global 60 ms `@nestjs/throttler` TTL (`app.config.ts:17`, `env.validation.ts:60`, `.env.example:18`) disables API rate limiting across all endpoints.
- **`PHX-018` (P1)**: `env.validation.ts:25,428-470`, `secret-box.service.ts:11-16`, `net-guard.ts:18-20`, `platform-admin.guard.ts:36-37` default `NODE_ENV` to `'development'` if unset, silently relaxing secret strength, SSRF guards, and fallback guards! Fail-closed startup (`NODE_ENV` required explicitly) is essential.
- **`PHX-032` (P1)**: `redis.service.ts:28-33` permanently abandons Redis reconnection after 3 retries in production (`AUD-07`).
- **`PHX-037` (P2)**: Web `open-next.config.ts` / `wrangler.jsonc` Cloudflare setup cannot compile locally because `@opennextjs/cloudflare` is absent from `web-frontend/node_modules`.

---

## 3. Operational Failure Mode Analysis (§24)

| Failure Scenario | Current Observable / Estimated Behavior | Evidence / Gap |
|---|---|---|
| **1. PostgreSQL Unavailable** | `Docker HEALTHCHECK` on `/health/live` still reports container **HEALTHY** (`Dockerfile:62`); unit suite contains `DevFallbackStore` warnings when offline, while prod queries fail with Prisma errors (`http-exception.filter.ts` lacks full RFC 7807 standardization `PHX-038`) | `Dockerfile:62`, `PHX-034` |
| **2. Redis Disconnects** | After `3` fast retries (`redis.service.ts:28-33`), Redis stays **permanently disconnected** until manual backend container restart (`PHX-032`), breaking shared cache invalidation, throttles, locks, and Socket.IO pub/sub | `PHX-032` (`AUD-07`) |
| **3. AI Provider Fails / Slow** | Outbound provider errors propagate cleanly per request, **HOWEVER** 60 ms throttle (`PHX-012`) fails to shield upstream retries/abuse from exhausting concurrency or spend | `PHX-012` |
| **4. WhatsApp API Unavailable** | `OutboxService` (`168-270`) provides durable async retry semantics for outbox-queued events; direct synchronous calls rely on request-time error handling | `outbox.service.ts:168-270` |
| **5. Background Worker Crashes** | Workers run inside the same NestJS deployment topology on one VPS (`compose.yaml`); a crash restarts the entire API+Worker process, dropping active WebSocket/HTTP connections simultaneously | `PHX-034` |
| **6. Deployment Fails Halfway** | `deploy-backend.sh` creates a pre-migration `pg_dump` backup cleanly (good!), **BUT** has zero automated container image rollback if health fails (`PHX-034`) | `deploy-backend.sh:65-72` |
| **7. Migration Fails** | `prisma migrate deploy` aborts; operator must manually restore from `/opt/intellixbot/backups/` because `deploy-backend.sh` lacks automated recovery scripts | `deploy-backend.sh` |
| **8. Server Restarts During Active Ops** | In-flight non-atomic task holds (`PHX-020`) risk partial task creation state; WebSocket clients must reconnect cleanly; `runWithEmployeeLock` in-memory/Redis locks reset safely after restart unless Redis stayed disconnected (`PHX-032`) | `PHX-020`, `PHX-032` |

---

# 22 — Test Coverage and Regression Test Plan

> **Audit Scope**: Verification of existing automated tests across `backend/`, `web-frontend/`, and `mobile-frontend/`, identification of blind spots and skipped suites, and the mandatory regression test plan required prior to release (`§33` / `§35` / `§36 Q15`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`

---

## 1. Executed Test & Static Check Ledger (Observed Directly)

| Target | Command Executed | Outcome | Exact Numbers / Failures / Skips Observed | Blind Spots & Notes |
|---|---|---|---|---|
| **Backend Schema** | `npx prisma validate` | **PASS** | `exit 0` (`398` models valid) | Schema syntax valid; does not test DB index perf or cascade behavior |
| **Backend `tsc` (default heap)** | `npx tsc --noEmit` | **FAIL (OOM)** | V8 heap out of memory (`exit 134`) | Fails without `NODE_OPTIONS=--max-old-space-size=3072` |
| **Backend `tsc` (3072MB heap)** | `NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit` & `-p tsconfig.build.json` | **PASS** | `0` errors (`BUILD_TSC_EXIT:0`, `ALL_TSC_EXIT:0`) | Requires increased memory flag locally & in Docker (`Dockerfile:27`) |
| **Backend Unit Suites** | `NODE_OPTIONS=--max-old-space-size=3072 npx jest --testPathPattern=test/unit --passWithNoTests --maxWorkers=3` | **PASS** | **`105` suites passed (`105` total), `1,217` tests passed (`1,217` total), `0` failed, `0` skipped** (`748.562s`) | Force-exited worker due to open handles/timers (`--detectOpenHandles` needed); relies heavily on mocks & `DevFallbackStore` |
| **Backend Integration** | `NODE_OPTIONS=--max-old-space-size=3072 npm run test:integration -- --passWithNoTests --runInBand` | **PASS** | **`7` suites passed (`7` total), `33` tests passed (`33` total), `0` failed, `0` skipped** (`676.799s`) | Exercises service specs cleanly (`auth`, `organizations`, `invitations`, `health`, `workspaces`, `session`, `projects-tasks`), mostly mocked/local without live multi-tenant PG cluster stress |
| **Backend E2E / Live DB / Lint** | `test:e2e`, `npm run lint` | **NOT EXECUTED** | Not run in read-only audit | Live multi-container E2E HTTP suite against real PG+Redis not verified |
| **Web Unit Tests** | `cd web-frontend && npm test` | **PASS** | **`317` passed, `0` failed, `0` skipped across `70` suites** (`5001.9ms`) | Unit/helper mocks pass; does not execute full browser E2E flows (`PHX-035` 401 undetected) |
| **Web TypeScript** | `cd web-frontend && npx tsc --noEmit` | **FAIL** | **`10` TS2307 errors across `5` files** | Missing `@opennextjs/cloudflare` (`open-next.config.ts:4`) + stale `.next*`/`private/tmp` typegen files |
| **Mobile Drift & Static Checks** | `check:permissions-drift`, `check:api-drift`, `npm run typecheck`, `swiftc -parse`, `node -c` | **PASS** | `320` permissions aligned; OpenAPI synced; `0` TS errors; Swift & Expo plugin syntax clean | Validates static contracts, not native runtime execution |
| **Mobile Jest Suites** | `cd mobile-frontend && npm test` | **PASS WITH SKIPS** | **`90` suites passed (`12` skipped), `90` of `102` total; `1,383` tests passed (`72` skipped), `1,455` total** (`24.802s`) | **`12` suites (`72` tests) skipped**; runs in Node Jest with mocked native bridge (`0` real Android/iOS runtime verification) |
| **Mobile ESLint** | `cd mobile-frontend && npx eslint src tests` | **FAIL** | **`890` problems (`2` errors, `888` warnings)** | `import/order` errors in `AttendanceHomeScreen.tsx:66` & `attendance-security.test.ts:4` |
| **Mobile Physical Device Builds** | Gradle APK / Xcode IPA | **NOT EXECUTED** | `0` native binary builds run | Blocked by `PROPOSED` native SDKs (`PHX-036`) |

---

## 2. Why Existing Tests Missed Current Critical Bugs

1. **Extensive Mocking & In-Memory Fallbacks (`DevFallbackStore`)**: Backend unit & integration tests mock Prisma or fall back to `DevFallbackStore`, missing PostgreSQL `@@unique` collisions (`PHX-024`), `onDelete: Cascade` deletions (`PHX-033`), and missing composite indexes (`PHX-033`).
2. **Isolation of Service Calls from Real Security Matrices**: Tests checked individual service read policies (e.g., `dashboards-authorization.unit.spec.ts`), missing aggregator paths (`DepartmentsService` `PHX-003`, `WorkloadService` `PHX-004`, `duplicateTask` `PHX-001`, `task-read-policy` direct subtask IDs `PHX-002`, and `updateTask` disabling proof fields `PHX-021`).
3. **Config/Environment Unit Gaps**: No test asserted that `@nestjs/throttler` TTL (`PHX-012`) operates in milliseconds (`60000`) rather than `60` ms, or that missing `NODE_ENV` fails closed (`PHX-018`).
4. **Silent Skips & Missing CI Matrix (`PHX-034`, `PHX-038`)**: CI omitted `web-frontend` (`10` TS errors), `mobile-frontend` (`2` ESLint errors, `12` skipped Jest suites), and real PostgreSQL/Redis containers.

---

## 3. Mandatory Pre-Release Regression Test Suite (§36 Q15)

| Test Category | Target Defect IDs | Required Concrete Test Cases |
|---|---|---|
| **Multi-Tenant & Cross-Project IDOR Suite (Live PG)** | `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-006`, `PHX-007` | Synthetic Tenant A & Tenant B tests: `duplicateTask` foreign `targetTaskListId` `403/404`; direct subtask ID inside `PRIVATE` parent `403`; dept/workload excludes `PRIVATE`/`RESTRICTED`; global search hides `projectId: null` & internal attachments from `EXTERNAL_CLIENT`; all task foreign keys validate `workspaceId` |
| **RBAC, Role Escalation & Seat Quota Suite** | `PHX-013`, `PHX-014`, `PHX-015`, `PHX-016`, `PHX-017`, `PHX-019` | `EXTERNAL_CLIENT` restricted-scope tests; `actorRank === 0` escalation tests; org perm cache invalidation timing tests; capped-seat `reactivateMember` & `convertGuestToMember` rejection tests; parallel OTP resend race test; OAuth missing-nonce rejection test |
| **Task Governance, Checklists & Client Approvals** | `PHX-009`, `PHX-010`, `PHX-020`, `PHX-021`, `PHX-022`, `PHX-023` | Assignee `403` attempting to disable `requiresCompletionProof`/`Location`/`ClientApproval`; `duplicateTask` triggers `approvalGate.created`/`assign`; concurrent `client-portal.decideApproval` replay returns `409`; checklist proof rejects non-assignee when `!requiresApproval`; `listReviewQueue` `TEAM` boundary test; time-entry post-approval `409`; `PERSONAL` template owner check |
| **HRMS & Payroll Real-DB Suite** | `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`, `PHX-028`, `PHX-033` | 2nd / off-cycle / post-reversal payroll run in same `periodKey` finishes with distinct `payslipNumber` (no `P2002`); retro & reversal SoD `403` on self-approval; concurrent expense approval single-winner test; `Employee`/`Workspace` hard delete blocked by `onDelete: Restrict`; careers portal returns `404` for suspended workspaces; Float -> Decimal parity math assertions |
| **Security, CSV, SSRF, WhatsApp & Infra Chaos** | `PHX-008`, `PHX-011`, `PHX-012`, `PHX-018`, `PHX-029`, `PHX-030`, `PHX-031`, `PHX-032`, `PHX-039` | Throttle blocks request N+1 within 60s window; `exportActivity` CSV neutralizes `=+\-@\t\r` formulas; WhatsApp `STOP` isolated between `+1...1234567890` and `+91...1234567890`; `guardedFetch` two-phase DNS rebinding test; disabled module skips `AutomationRuntimeService`; Redis reconnect after container restart; `/health/ready` returns 503 when PG/Redis stopped |
| **Web E2E & Build Matrix** | `PHX-035`, `PHX-037` | `npx tsc --noEmit` exits `0`; Playwright E2E clicking Adjustment CSV Export & Import Template download returning `200` CSV (no `401` and zero `alert()` popups) |
| **Mobile CI & Physical Hardware Protocol** | `PHX-036`, `PHX-038` | `npx eslint src tests` exits `0`; `0` skipped Jest suites; signed APK/IPA build + Android/iOS device matrix verifying Push delivery, QR scan, Background GPS survival, and Offline replay sync |

---

# 23 — Consolidated Findings Registry

> **Deduplication Policy**: Every unique technical/security/product defect observed across Reports `03`–`22` is mapped to a single canonical `PHX-###` ID.  
> **Machine-Readable Exports**: [findings-registry.json](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.json) | [findings-registry.csv](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/findings-registry.csv)  
> **Total Canonical Findings**: **`39`** (`10` P0 Critical, `21` P1 High, `8` P2 Medium, `0` standalone P3).

---

## Summary Counts by Severity

| Severity | Count | Key Themes |
|---|---|---|
| **P0 — Critical** | **10** | Cross-workspace `duplicateTask`, Subtask private leak, Department/Workload private leaks, 60 ms throttle collapse, Task proof/approval bypass, Payroll `P2002` crash, Payroll retro/reversal SoD bypass, Expense/Benefit `decideLinkedApproval` bypass & race |
| **P1 — High** | **21** | HR doc write scope, unvalidated task FKs, Search null-project/internal attachment leak, Activity CSV PII+formula injection, Time entry scope/immutability, Personal template ownership, Role/Org cache & rank/delegation bugs, `EXTERNAL_CLIENT` scope omission, Seat limit bypass, Auth resend/OAuth nonce, `NODE_ENV` dev default, Client portal replay, Checklist assignee/team scope, Recruitment/Exit/Careers portal bugs, WA `slice(-10)` opt-out collision, Redis 3-retry quit, DB `Cascade` + `787` unindexed FKs, Infra/CI/healthcheck gaps, Web CSV `401`, Mobile native blockers & iOS `'APNS'` mismatch |
| **P2 — Medium** | **8** | Shared Google quota, `RESTRICTED` project list/detail + permanent creator, `16` Float attendance/HRMS columns & orphan location retention, SSRF DNS TOCTOU + MCP CORS, AI float math & disabled-module automations, Web dep/Cloudflare 10 TS errors + `TaskDetailDrawer` alerts, Non-RFC errors/Slack claim/40+ nav/mobile lint/skipped suites, Private report shareToken bypass |

---

## Master Registry Table

| ID | Sev | Module | Platform | Finding Title | Report Ref | Status |
|---|---|---|---|---|---|---|
| **PHX-001** | **P0** | Tasks | Backend | `duplicateTask` accepts foreign `targetTaskListId` across workspaces (`tasks.service.ts:5649-5685`) | `04`, `06` | Open (New) |
| **PHX-002** | **P0** | Tasks | Backend | `assertTaskReadable` omits parentTask check on direct subtask ID access (`task-read-policy.helper.ts:234-240,264-305`) | `03`, `04`, `06` | Partially Fixed |
| **PHX-003** | **P0** | Departments | Backend | `getDepartmentTasks` & `getDepartmentReports` leak private/restricted project tasks (`1223-1365`) | `03`, `04`, `13` | Not Fixed |
| **PHX-004** | **P0** | Workload | Backend | `workload` aggregates tasks from `PRIVATE`/`RESTRICTED` projects without project visibility check (`28-56,183-217`) | `03`, `04`, `13` | Not Fixed |
| **PHX-005** | **P1** | HR Employees | Backend | `uploadEmployeeDocument` & `deleteEmployeeDocument` omit `getVisibleEmployeeIdsForScope` (`513-539,565-588`) | `03`, `04`, `08` | Partially Fixed |
| **PHX-006** | **P1** | Tasks / Settings | Backend | Unvalidated foreign relation IDs across task mutations and task settings (`tasks.service.ts`, `task-settings.service.ts`) | `03`, `04`, `06` | Partially Fixed |
| **PHX-007** | **P1** | Search | Backend | `searchWorkspace` leaks `projectId: null` lists and internal task attachments (`570-580,672-685`) | `03`, `04`, `13` | Partially Fixed |
| **PHX-008** | **P1** | Activity Feed | Backend | `exportActivity` omits PII export permission, includes phone/email, lacks CSV formula neutralization (`952-1023,1055`) | `04`, `13` | Open (New) |
| **PHX-009** | **P1** | Time Tracking | Backend | `listTaskTimeEntries` lacks full scope filtering and entries remain editable post-approval (`655-657,801-832,928-941`) | `03`, `06`, `07` | Partially Fixed |
| **PHX-010** | **P1** | Task Templates | Backend | `deleteTaskTemplate` lacks creator check for `PERSONAL` templates (`707-722`) | `03`, `06` | Not Fixed |
| **PHX-011** | **P2** | Location Intel | Backend | Global cross-tenant Google Maps quota counter allows noisy-neighbor DoS (`157-163`) | `03`, `09` | Not Fixed |
| **PHX-012** | **P0** | Rate Limiting | Backend | Global throttle TTL configured as `60` ms instead of `60000` ms (`app.config.ts:17`, `.env.example:18`) | `05`, `10`, `11`, `15` | Open (New) |
| **PHX-013** | **P1** | RBAC & Roles | Backend | Reset role permission flaw, `actorRank === 0` skip, org delegation scope, missing org cache eviction | `03`, `05` | Partially Fixed |
| **PHX-014** | **P1** | RBAC Scope | Backend | `EXTERNAL_CLIENT` omitted from restricted-scope enforcement (`restricted-scope.service.ts:4,29-42`) | `05` | Open (New) |
| **PHX-015** | **P1** | Workspaces / Billing | Backend | `reactivateMember` bypasses seat limit on `SUSPENDED`; `convertGuestToMember` skips owner/seat/override guards | `03`, `05`, `14` | Partially Fixed |
| **PHX-016** | **P1** | Orgs & Invites | Backend | Missing org cache eviction, suspended org check, and active invite role overwrite (`organizations`/`invitations`) | `03`, `05` | Partially Fixed |
| **PHX-017** | **P1** | Auth | Backend | OTP resend race condition (`challenge.service.ts:260-276`) & optional Google OAuth nonce (`google-oauth.service.ts:267-269`) | `05` | Open (New) |
| **PHX-018** | **P1** | Config & Security | Backend | `NODE_ENV` defaults to `development`, relaxing env validation, `secret-box`, SSRF guard, and platform admin checks | `05`, `12`, `21` | Open (New) |
| **PHX-019** | **P2** | Projects | Backend | `RESTRICTED` project list/detail visibility mismatch + permanent unrevokable `createdBy` override (`622-634,724-753`) | `03`, `06` | Partially Fixed |
| **PHX-020** | **P0** | Tasks & Approvals | Backend | `duplicateTask` bypasses `approvalGate.created`/`assign` & drops subtasks/proofs; non-atomic creation hold (`1099-1237,5660-5785`) | `03`, `06` | Not Fixed |
| **PHX-021** | **P0** | Tasks & Governance | Backend | Assignee can turn off `requiresCompletionProof`, `requiresLocationVerification`, `requiresClientApproval` via `updateTask` (`3620-3669`) | `06`, `09` | Open (New) |
| **PHX-022** | **P1** | Client Portal | Backend | `decideApproval` omits terminal status lock (`PENDING`), allowing replayable client sign-offs (`799-839`) | `06` | Open (New) |
| **PHX-023** | **P1** | Checklists | Backend | `submitItemProof` skips `assignedUserId` check when `!requiresApproval`; `listReviewQueue` omits team scope (`1730-1744,2559-2566`) | `03`, `06` | Partially Fixed |
| **PHX-024** | **P0** | HRMS Payroll | Backend/DB | `HrmsPayslip @@unique([workspaceId, payslipNumber])` collides (`P2002`) on 2nd/off-cycle/post-reversal run (`2032`) | `08`, `15` | Open (New) |
| **PHX-025** | **P0** | HRMS Payroll | Backend | Retro adjustment & reversal allow preparer (`HRMS_PAYROLL_PREPARE`) self-approval/auto-finalize without SoD (`2421-2705`) | `08`, `14` | Open (New) |
| **PHX-026** | **P0** | HRMS Expenses/Perf | Backend | Expenses, benefits, and performance bypass `decideLinkedApproval`, swallow submit errors, and race (`AUD-03`/`05`/`06`) | `03`, `08`, `14` | Not Fixed |
| **PHX-027** | **P1** | HRMS Recruit/Exit | Backend | Requisition/offer/exit lack SoD, transition guards & scope; public careers exposes non-`ACTIVE` workspaces | `03`, `08` | Partially Fixed |
| **PHX-028** | **P2** | Attendance/HRMS/Loc | Backend/DB | `16` `Float` attendance/leave/retro columns cause precision drift; `LocationRetentionService:69` misses orphan `LocationPoint`s | `03`, `07`, `08`, `09` | Not Fixed |
| **PHX-029** | **P1** | WhatsApp | Backend | `applyInbound` STOP/START matches by `endsWith: from.slice(-10)` (`776-778`) + 3 split webhook controllers | `11` | Open (New) |
| **PHX-030** | **P2** | Network / MCP | Backend | `guardedFetch` omits IP pinning (DNS-rebinding TOCTOU) (`net-guard.ts:160-176`) & `McpServerController` unconstrained CORS | `12` | Open (New) |
| **PHX-031** | **P2** | AI & Automations | Backend | AI nano billing converts via `::float8`/`* 1e9`; `AutomationRuntimeService` (`208-305`) executes rules for disabled modules | `10`, `12`, `14` | Open (New) |
| **PHX-032** | **P1** | Redis | Backend | `RedisService` (`28-33`) stops reconnecting permanently after 3 retries in production (`AUD-07`) | `03`, `15`, `21` | Not Fixed |
| **PHX-033** | **P1** | Database Schema | PostgreSQL | `onDelete: Cascade` on payroll/audit/AI ledgers + `787` FK `*Id` columns lacking leading `@@index`/`@@unique` | `08`, `14`, `15` | Open (New) |
| **PHX-034** | **P1** | Infra & CI/CD | DevOps | `Dockerfile:62` checks `/live` not `/ready`; `deploy-backend.sh` lacks rollback; single-VPS SPOF; CI skips Web/Mobile/DB/Redis | `03`, `15`, `21` | Not Fixed |
| **PHX-035** | **P1** | Web Attendance | Web UI | `AdjustmentLedgerPanel:51` & `ImportWizardPanel:161` use `localStorage.getItem('token')` (empty) -> `401` on export/import downloads | `07`, `16` | Open (New) |
| **PHX-036** | **P1** | Mobile Native | Mobile/Backend | Android FCM & QR ML Kit `PROPOSED`; iOS Swift emits `'APNS'` rejected (`APNS_DIRECT_NOT_SUPPORTED`); 0 real device builds | `03`, `07`, `09`, `17` | Not Fixed |
| **PHX-037** | **P2** | Web Platform | Web UI | Web Next 14 vs 16 skew + missing `@opennextjs/cloudflare` (`10` TS errors), dead `api-client.ts`, `3,787`L `TaskDetailDrawer` w/ `6` `alert()`, dual engines | `13`, `14`, `16`, `19` | Open (New) |
| **PHX-038** | **P2** | Governance/UX/Lint | All | Non-RFC-7807 errors (`AUD-10`), false Slack claim (`featureParityRegistry:331`), `40+` nav items, 2 Mobile ESLint errors, 12 skipped suites | `03`, `17`, `19` | Not Fixed |
| **PHX-039** | **P2** | Reports | Backend | `getSharedReportByToken` omits `visibility === 'PRIVATE'` check (`524-537,571-596`) | `04`, `13` | Open (New) |

---

# 24 — Prioritized Remediation Roadmap

> **Objective**: Sequence all `39` canonical Phoenix findings (`PHX-001`–`PHX-039`) by dependency order and production risk before customer onboarding.  
> **Release Gate Mapping**: Mapped directly to the **14 Execution Phases** detailed in Report `25`.

---

## Sequencing Architecture (Dependency DAG)

```mermaid
flowchart TD
  P1["Phase 1: Critical Backend Security & Payroll Blockers (P0)"] --> P2["Phase 2: Multi-Tenant, RBAC & Auth Hardening"]
  P1 --> P4["Phase 4: Tasks, Projects & Approvals Hardening"]
  P2 --> P3["Phase 3: PostgreSQL Integrity & Safe Indexes"]
  P3 --> P5["Phase 5: Attendance Precision & Retention"]
  P3 --> P6["Phase 6: HRMS Recruitment & Offboarding"]
  P2 --> P7["Phase 7: WhatsApp & AI Cost/Identity Safeguards"]
  P2 --> P8["Phase 8: Automation Runtime & SSRF"]
  P2 --> P9["Phase 9: Billing & Seat Quota"]
  P10["Phase 10: Web CSV 401 Fix & TypeScript Recovery"] --> P12["Phase 12: UI/UX Simplification & RFC 7807"]
  P11["Phase 11: Mobile Native SDKs, iOS Push & ESLint"] --> P14["Phase 14: Full Cross-Platform QA & Production Release Gate"]
  P12 --> P14
  P13["Phase 13: Infra Health/Rollback, Redis & Multi-Target CI"] --> P14
```

---

## Phase-by-Phase Execution Plan

### Gate A — Pre-Alpha / Closed Internal Pilot Blockers (Must Fix First)
1. **Phase 1 — Critical Backend Security & P0 Data Leaks / Payroll Blockers**:
   - Scope: `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-012`, `PHX-020`, `PHX-021`, `PHX-024`, `PHX-025`, `PHX-026`.
   - Outcome: Closes cross-workspace task injection, private project side-channels, task proof disabling, `60ms` rate-limit collapse, payroll `P2002` payslip crash, payroll retro/reversal SoD bypass, and expense/benefit approval bypasses/races.
2. **Phase 2 — Multi-Tenant Isolation, RBAC & Auth Hardening**:
   - Scope: `PHX-007`, `PHX-008`, `PHX-013`, `PHX-014`, `PHX-016`, `PHX-017`.
   - Outcome: Locks `EXTERNAL_CLIENT` into `restricted-scope`, evicts org permission caches, enforces OTP resend concurrency & Google nonce, hardens CSV exports & global search.

### Gate B — Enterprise Multi-Tenant & Financial Integrity (Required for Public Web Launch)
3. **Phase 3 — Database Integrity (`onDelete: Restrict` + Hot FK Indexes)**:
   - Scope: `PHX-033` (strictly forward-only safe migrations per `AGENTS.md` §4).
4. **Phase 4 — Tasks, Checklists, Projects & Client Approvals**:
   - Scope: `PHX-006`, `PHX-009`, `PHX-010`, `PHX-019`, `PHX-022`, `PHX-023`.
5. **Phase 5 — Attendance Precision & Location Retention**:
   - Scope: `PHX-028` (Float -> Decimal migration + orphan `LocationPoint` discovery).
6. **Phase 6 — HRMS Documents, Recruitment & Offboarding**:
   - Scope: `PHX-005`, `PHX-027` (`ACTIVE` workspace careers filter + exit/offer/requisition SoD).
7. **Phase 7 & Phase 8 — AI/WhatsApp & Automations/Integrations**:
   - Scope: `PHX-029`, `PHX-030`, `PHX-031`.
8. **Phase 9 — Billing & Seat Limits**:
   - Scope: `PHX-015` (atomic seat checks on `reactivateMember` and `convertGuestToMember`).
9. **Phase 10 — Web Functional Repair (`401` Downloads & `tsc` 0 Errors)**:
   - Scope: `PHX-035`, `PHX-037` (fix memory-token CSV download, align dependencies/OpenNext/tsconfig, delete dead `api-client.ts`, eliminate `alert()`).
10. **Phase 13 — Reliability, Redis Reconnect, Health Probes & CI**:
    - Scope: `PHX-011`, `PHX-018`, `PHX-032`, `PHX-034`.

### Gate C — Native Mobile Store Release & Product Polish
11. **Phase 11 — Mobile Native Completion & Hardware QA**:
    - Scope: `PHX-036` (owner approval of FCM + ML Kit/CameraX `PROPOSED` deps, align iOS push vs backend APNs/FCM, run real device builds & soak tests) + fix mobile ESLint errors (`PHX-038`).
12. **Phase 12 — UI/UX Simplification & Governance Hygiene**:
    - Scope: `PHX-037` (decompose `TaskDetailDrawer`, consolidate dual reporting/billing portals), `PHX-038` (RFC 7807 filter standardization, trim fallback nav groups, drop false Slack registry entry), `PHX-039` (`getSharedReportByToken` `PRIVATE` check).
13. **Phase 14 — Full-Stack Regression, Un-Skipped Mobile Suites & Load Validation**:
    - Un-skip the `12` skipped mobile Jest suites, add PostgreSQL+Redis CI execution, run synthetic k6 multi-tenant load tests, and validate security regression battery before switching verdict from `NO-GO` -> `GO`.

---

# 25 — AI Coding Agent Remediation Prompt Pack

> **Usage Rules (§34)**: Do **NOT** execute these prompts during this read-only audit. Execute sequentially by phase order (`Phase 1` -> `Phase 14`). Every prompt adheres to `AGENTS.md` (zero live DB data loss, no `PROPOSED` native SDK installation without owner sign-off, RFC 7807 error envelopes, strict TypeScript, and mandatory regression tests).

---

## Phase 1: Critical Backend Security & P0 Payroll Blockers
- **Issue IDs**: `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-012`, `PHX-020`, `PHX-021`, `PHX-024`, `PHX-025`, `PHX-026`
- **Relevant Files**:
  - `backend/src/modules/tasks/tasks.service.ts` (`1099-1237, 3620-3669, 4441-4625, 5649-5785`)
  - `backend/src/modules/tasks/helpers/task-read-policy.helper.ts` (`234-240, 264-305`)
  - `backend/src/modules/departments/departments.service.ts` (`1223-1365`)
  - `backend/src/modules/workload/workload.service.ts` (`28-56, 183-217`)
  - `backend/src/config/app.config.ts` (`17`), `backend/src/app.module.ts` (`79`), `backend/src/config/env.validation.ts` (`60`), `backend/.env.example` (`18`)
  - `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts` (`2032, 2421-2466, 2524-2591, 2612-2705`)
  - `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts` (`348-440, 606-738`)
  - `backend/src/modules/hrms/services/hrms-performance.service.ts` (`664-682`)
- **Prompt**:
  1. In `TasksService.duplicateTask`, verify `targetTaskListId` belongs to the caller's `workspaceId` and authorized target project (`PHX-001`), enforce `approvalGate.created`/`assign`, preserve mandatory proof flags, and wrap creation holds in `tasks.service.ts` inside an ACID `$transaction` (`PHX-020`).
  2. In `task-read-policy.helper.ts`, always load/evaluate ancestor `parentTaskId` project visibility on direct subtask lookups (`PHX-002`).
  3. In `TasksService.updateTask`, separate compliance fields (`requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, `requiresClientApproval`) from general `TASK_UPDATE` and reject relaxation unless the actor holds non-assignee manager/governance authorization (`PHX-021`).
  4. Intersect `DepartmentsService.getDepartmentTasks`/`getDepartmentReports` (`PHX-003`) and `WorkloadService` (`PHX-004`) with `task-read-policy` project visibility filters.
  5. Convert `@nestjs/throttler` TTL defaults/validation across `app.config.ts`, `env.validation.ts`, and `.env.example` to `60000` milliseconds (`PHX-012`).
  6. In `HrmsPayrollRunsService.finalizeRun`, include `run.runNumber` in `payslipNumber` (`PS-${periodKey}-R${run.runNumber}-${employeeCode}`) to eliminate `P2002` collisions (`PHX-024`), enforce dedicated checker approval + `createdById !== actorUserId` + employee exclusion on `decideRetroAdjustment`, `reverseRetroAdjustment`, and two-step approval on `reverseRun` (`PHX-025`).
  7. In `hrms-expenses-benefits.service.ts` and `hrms-performance.service.ts`, remove error swallowing around workflow submissions, enforce atomic `PENDING` row claim in approvals, and route all decisions exclusively through `decideLinkedApproval` (`PHX-026`).
- **Acceptance Criteria & Regression Tests**: Multi-tenant integration tests for cross-workspace `duplicateTask` `403/404`, direct subtask ID private project `403`, dept/workload filtering of `PRIVATE` tasks, throttle blocking above configured per-minute quota, assignee `403` disabling proof rules, two payroll runs finalizing in same `periodKey` without `P2002`, retro SoD `403`, and concurrent double-approve expense test resulting in exactly 1 approval.

---

## Phase 2: Multi-Tenant Isolation, RBAC & Auth Hardening
- **Issue IDs**: `PHX-007`, `PHX-008`, `PHX-013`, `PHX-014`, `PHX-016`, `PHX-017`
- **Relevant Files**: `productivity-views.service.ts:570-580,672-685`, `activity-feed.service.ts:952-1023,1055`, `roles.service.ts:116-128,202-216,669-702,744-756`, `authorization.service.ts:1388-1420`, `restricted-scope.service.ts:4,29-42`, `organizations.service.ts:543-860`, `invitations.service.ts:1788-1808,1849,1913-1956`, `challenge.service.ts:260-276`, `google-oauth.service.ts:267-269`
- **Prompt**: Add `EXTERNAL_CLIENT` to `restricted-scope.service.ts`; require explicit permission for role reset (`roles.service.ts`), enforce `actorRank === 0` hierarchy checks cleanly, gate org delegation strictly by scope, evict organization permission caches across `RolesService`/`OrganizationsService` updates, validate suspended org checks & block active-invite role overwrites in `InvitationsService`, add strict permission check + drop unnecessary PII + escape leading CSV formula characters (`=+\-@\t\r`) in `exportActivity`, filter `projectId: null` and internal attachments out of external/restricted `searchWorkspace`, lock OTP resend atomically in `ChallengeService`, and mandate verified Google OAuth `nonce`.
- **Acceptance Criteria & Regression Tests**: RBAC matrix integration suite covering `EXTERNAL_CLIENT`, rank-0 custom role safety, org cache invalidation timing, CSV formula injection cell assertions, search isolation tests, and parallel OTP resend race test.

---

## Phase 3: Database Integrity (Safe Online Migration)
- **Issue IDs**: `PHX-033`
- **Relevant Files**: `backend/prisma/schema.prisma`, new forward-only SQL migration under `backend/prisma/migrations/`
- **Constraints**: **NEVER** run `migrate reset`, `db push --force-reset`, or drop tables/columns containing user data (`AGENTS.md` §4). Deploy via `prisma migrate deploy` only.
- **Prompt**: Change `onDelete: Cascade` to `onDelete: Restrict` on financial/audit relations (`HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, `ApprovalAuditLog`) and generate forward-only non-destructive indexes (`Task(workspaceId, projectId, statusId)`, `ProjectMember(userId, projectId)`, `WorkspaceMembership(roleId)`, `LocationPoint(workspaceId, recordedAt)` plus prioritized FK gaps from the `787` unindexed FK scan).
- **Acceptance Criteria & Regression Tests**: `npx prisma validate` exits 0; PostgreSQL test proving physical deletion of Workspace/Employee with financial records fails cleanly; `EXPLAIN` plan confirms index scan on hot task/location lookups.

---

## Phase 4: Tasks, Projects, Checklists & Approvals
- **Issue IDs**: `PHX-006`, `PHX-009`, `PHX-010`, `PHX-019`, `PHX-022`, `PHX-023`
- **Relevant Files**: `tasks.service.ts`, `task-settings.service.ts`, `time-tracking.service.ts`, `task-unified.service.ts`, `project-access.service.ts`, `client-portal.service.ts`, `checklists.service.ts`
- **Prompt**: Validate every FK (`statusId`, `listId`, etc.) against caller `workspaceId` in `TasksService` & `TaskSettingsService`; enforce task visibility + post-approval immutability in `TimeTrackingService`; restrict `PERSONAL` template deletion to `createdById`; unify `RESTRICTED` list/detail predicate & make `createdBy` non-permanent in `ProjectAccessService`; atomically guard `PENDING` status in `ClientPortalService.decideApproval`; enforce assignee ownership in `ChecklistsService.submitItemProof` regardless of `!requiresApproval` and filter `listReviewQueue` by `teamReportUserSet`.
- **Acceptance Criteria & Regression Tests**: Integration tests covering foreign relation FKs, post-approval time-entry `409`, personal template `403`, removed creator revocation, client sign-off replay `409`, and checklist team scope.

---

## Phase 5: Attendance Precision & Location Retention
- **Issue IDs**: `PHX-028`
- **Relevant Files**: `backend/prisma/schema.prisma`, `backend/src/modules/location-intelligence/services/location-retention.service.ts`
- **Constraints**: Non-destructive `ALTER COLUMN ... TYPE NUMERIC(...) USING col::numeric` migration preserving all stored attendance & leave values (`AGENTS.md` §4).
- **Prompt**: Migrate the `16` Attendance/HRMS `Float` allowance, balance, and payable-unit columns (`AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, `HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsLeaveLedger.balanceAfter`, `HrmsPayrollRetroAdjustment.deltaPayableDays`) to fixed `Decimal`, and update `LocationRetentionService` (`69`) to discover workspaces with aged `LocationPoint` records even when `LocationTrackerState` is absent.
- **Acceptance Criteria & Regression Tests**: Non-destructive migration test against seeded sample rows; unit & retention tests confirming zero orphan GPS points past retention window and exact decimal math.

---

## Phase 6: HRMS Documents, Recruitment & Offboarding
- **Issue IDs**: `PHX-005`, `PHX-027`
- **Relevant Files**: `hr/services/employees.service.ts`, `hrms-recruitment.service.ts`, `hrms-offboarding.service.ts`
- **Prompt**: Enforce `getVisibleEmployeeIdsForScope` in `EmployeesService.uploadEmployeeDocument`/`deleteEmployeeDocument`; gate `getPublicCareersPortal`/`submitPublicApplication` on `workspace.status === 'ACTIVE'`; enforce state transitions, maker-checker prohibition, `decideLinkedApproval`, and exit visibility scope in `decideRequisition`, `actOnOffer`, and `decideExit`.
- **Acceptance Criteria & Regression Tests**: Cross-dept doc write `403`, suspended-workspace careers `404`, and SoD / state-machine rejection tests for requisitions, offers, and employee exits.

---

## Phase 7: AI Billing Precision & WhatsApp Consolidation
- **Issue IDs**: `PHX-029`, `PHX-031` (AI scope)
- **Relevant Files**: `whatsapp-cloud.service.ts:776-778`, `whatsapp-identity.service.ts`, 3 WhatsApp webhook controllers, `ai-billing.service.ts:813`, `platform-ai-control.controller.ts:399`
- **Prompt**: Replace `endsWith: from.slice(-10)` in `WhatsappCloudService.applyInbound` with `WhatsappIdentityService` normalized full-E.164 resolution; consolidate the 3 fragmented WhatsApp webhook controllers cleanly without breaking Meta/webhook signature routes; convert AI nano-dollar USD inputs via `Prisma.Decimal` / SQL `NUMERIC` instead of `::float8` and JS `* 1e9`.
- **Acceptance Criteria & Regression Tests**: International suffix collision test (`+1` vs `+91` trailing 10 digits) proving isolated opt-out; nanodollar boundary tests (`0.01`, `19.995`).

---

## Phase 8: Automations Runtime Gating & SSRF Hardening
- **Issue IDs**: `PHX-030`, `PHX-031` (Automation scope)
- **Relevant Files**: `automation-runtime.service.ts:208-305`, `net-guard.ts:160-176`, `mcp-server` controller/module
- **Prompt**: Verify active workspace module/subscription enablement inside `AutomationRuntimeService` prior to rule evaluation/execution; pin the validated public IP in `guardedFetch` dispatcher/connect options (re-validating redirects manually) to close DNS-rebinding TOCTOU; constrain `McpServerController` CORS origins explicitly.
- **Acceptance Criteria & Regression Tests**: Integration test verifying disabled-module automation rules skip cleanly; two-phase mock DNS test proving SSRF IP rebinding failure; CORS header check.

---

## Phase 9: Billing & Subscription Seat Enforcement
- **Issue IDs**: `PHX-015`
- **Relevant Files**: `backend/src/modules/workspaces/workspaces.service.ts:2532-2540,3049-3163`, `subscription.service.ts`
- **Prompt**: Route `reactivateMember` (including from `SUSPENDED`) and `convertGuestToMember` through transactional `SubscriptionService` seat-quota verification + owner hierarchy & role-override hardening.
- **Acceptance Criteria & Regression Tests**: Capped-seat concurrency integration test proving `reactivateMember` and `convertGuestToMember` reject additions exceeding `maxSeats` and block guest promotion to owner/admin overrides by unauthorized actors.

---

## Phase 10: Web Functional Repair, `401` Fix & TypeScript Cleanliness
- **Issue IDs**: `PHX-035`, `PHX-037`
- **Relevant Files**: `web-frontend/src/components/attendance/operations/{AdjustmentLedgerPanel.tsx:51,ImportWizardPanel.tsx:161}`, `web-frontend/src/lib/{api/client.ts,api-client.ts}`, `web-frontend/package.json`, `open-next.config.ts`, `.next*` / `private/` typegen artifacts
- **Prompt**: Replace `localStorage.getItem('token')` downloads with authenticated blob fetch via `lib/api/client.ts` in-memory token + refresh flow; align `web-frontend` dependencies/OpenNext adapter per owner platform decision, purge stale `.next-location-qa`/`.next-notif-qa`/`private/tmp` typegen pollution, remove dead `src/lib/api-client.ts`, and replace `alert()` in `TaskDetailDrawer.tsx`.
- **Acceptance Criteria & Regression Tests**: `cd web-frontend && npx tsc --noEmit` exits `0` (`0` errors) and `npm test` remains `100%` passing; automated unit test confirms authenticated CSV download header uses in-memory token.

---

## Phase 11: Mobile Native Completion & Hardware QA
- **Issue IDs**: `PHX-036`, `PHX-038` (Mobile ESLint scope)
- **Relevant Files**: `AtmpPushModule.kt`, `AtmpQrScannerModule.kt`, `AtmpPlatformModules.swift`, `push-transport.service.ts`, `AttendanceHomeScreen.tsx:66`, `attendance-security.test.ts:4`
- **Constraints**: Obtain **explicit owner approval** before adding `PROPOSED` native Firebase/MLKit/CameraX libraries (`AGENTS.md` §3).
- **Prompt**: Fix both `import/order` ESLint errors; integrate owner-approved native FCM (Android & iOS) or backend APNs HTTP/2 dispatch so `AtmpPlatformModules.swift` push tokens match backend transport; integrate CameraX/ML Kit QR scanning in `AtmpQrScannerModule.kt`; execute signed physical Android/iOS builds verifying background GPS, QR, push, and offline sync.
- **Acceptance Criteria & Regression Tests**: `npx eslint src tests` exits `0` (`0` errors); green Android `.apk`/`.aab` & iOS `.ipa` builds; signed hardware test protocol report passes.

---

## Phase 12: UI/UX Simplification, RFC 7807 & Parity Cleanup
- **Issue IDs**: `PHX-037` (architecture cleanup), `PHX-038`, `PHX-039`
- **Relevant Files**: `http-exception.filter.ts`, `featureParityRegistry.ts:331-335`, `navigation-fallback.ts`, `TaskDetailDrawer.tsx`, `reports.service.ts:524-537,571-596`, `analytics` vs `reports`
- **Prompt**: Standardize all API errors into RFC 7807 Problem Details (`AUD-10`); remove non-existent Slack claim from `featureParityRegistry.ts`; group `navigation-fallback.ts` into progressive persona tiers; modularize `TaskDetailDrawer.tsx`; check `visibility !== 'PRIVATE'` (and revoke share tokens) in `ReportsService.getSharedReportByToken`.
- **Acceptance Criteria & Regression Tests**: Schema/integration assertions on Problem Details across `400`/`401`/`403`/`404`/`409`/`429`; unit test verifying private report share tokens fail with `403/404`.

---

## Phase 13: Performance, Redis Resilience, Fail-Closed `NODE_ENV` & Multi-Target CI
- **Issue IDs**: `PHX-011`, `PHX-018`, `PHX-032`, `PHX-034`
- **Relevant Files**: `env.validation.ts:25,428-470`, `secret-box.service.ts`, `net-guard.ts`, `platform-admin.guard.ts`, `redis.service.ts:28-33`, `location-google.service.ts:157-163`, `Dockerfile:62`, `deploy-backend.sh`, `.github/workflows/`
- **Prompt**: Partition Google Maps quota by `workspaceId`; require explicit `NODE_ENV` without insecure `'development'` fallback defaults; replace 3-retry quit in `RedisService` with bounded backoff retries; point `Dockerfile` `HEALTHCHECK` & deploy verify to `/api/v1/health/ready`; add image-tag auto-rollback to `deploy-backend.sh`; build full CI workflow testing Backend (with Postgres + Redis containers & `prisma migrate deploy`), Web (`tsc` + tests), and Mobile (`eslint` + `typecheck` + tests).
- **Acceptance Criteria & Regression Tests**: Multi-service GitHub Actions workflow runs green across all 3 apps; container flips unhealthy when DB/Redis stopped and reconnects cleanly when Redis resumes.

---

## Phase 14: Full-Stack Validation, Un-Skipping Skipped Tests & Enterprise Load Sign-Off
- **Issue IDs**: Cross-cutting pre-release gate
- **Relevant Files**: `mobile-frontend/tests/` (`12` skipped suites / `72` tests), `backend/test/`, synthetic load test suite
- **Prompt**: Un-skip or resolve all `12` skipped mobile Jest suites (`72` tests), add full Web & Mobile E2E smoke workflows against containerized staging, run synthetic multi-tenant `k6` load benchmarks (100 -> 10,000 orgs profile) against indexed PostgreSQL, and re-run the entire Project Phoenix regression matrix before promoting release verdict from `NO-GO` to `GO`.
- **Acceptance Criteria & Regression Tests**: 0 skipped CI suites, 0 TS/ESLint errors across Backend/Web/Mobile, signed hardware QA sign-off, and reproducible load benchmark artifacts.

---

# 26 — Open Founder and Product Decisions

> **Purpose**: Items discovered during Project Phoenix where business policy, vendor selection, deployment target, or dependency authorization cannot be decided unilaterally by engineering (`AGENTS.md` §1.4, §3, Audit `§07`, `§14`, `§17`).

---

## 1. Security, Compliance & Governance Decisions

1. **OTP Provider Selection & Documentation (`AGENTS.md` §1.4 — `STATUS: BLOCKED`)**
   - **Question**: Which production SMS / WhatsApp OTP vendor and SLA contract will power mobile-number login/registration in production?
   - **Context**: `AGENTS.md` prohibits selecting/mocking Twilio, MSG91, or Firebase Auth without owner-supplied documentation.

2. **Mobile Push Architecture — FCM on iOS vs Dual Backend APNs HTTP/2 (`PHX-036`)**
   - **Question**: Should iOS emit a Firebase Cloud Messaging (FCM) token using `@react-native-firebase/messaging` (requiring `AGENTS.md` §3 native dependency approval), OR should `PushTransportService` (`backend/src/modules/notifications/push-transport.service.ts:257-265`) implement direct Apple APNs HTTP/2 delivery?
   - **Current State**: Currently broken mismatch (`AtmpPlatformModules.swift:222-230` emits `'APNS'`, backend rejects with `APNS_DIRECT_NOT_SUPPORTED`).

3. **Native Mobile Dependency Approval (`PHX-036` / `AGENTS.md` §3 `PROPOSED` Gate)**
   - **Question**: Does the Founder formally approve linking Android Firebase Messaging SDK (`AtmpPushModule.kt`) and CameraX + Google ML Kit / VisionCamera QR scanner libraries (`AtmpQrScannerModule.kt`)?
   - **Impact**: Native Android push and QR attendance clock-in remain blocked without explicit approval.

4. **HRMS Creator / Approver Roles vs External Statutory Payroll Targets (`PHX-025`, Report `08`)**
   - **Question**: Should company owners (1-person/very small SMB tenants) have an explicit documented single-owner override policy for retro payroll adjustments/reversals, OR is strict two-person Maker-Checker (`creator !== approver`) mandatory across all workspace plans? Also, which exact countries/jurisdictions will be supported in Payroll v1 so tax/statutory formulas can be certified?

5. **Role Hierarchy & Custom Role Authority (`PHX-013`, `PHX-014`)**
   - **Question**: Confirm intended product permissions where policy ambiguity exists:
     - Can an `ADMIN` or delegated custom role reset system default roles, or must `Owner` retain exclusive system-role reset power?
     - Should `EXTERNAL_CLIENT` share identical restricted visibility boundaries with `GUEST` and `PROJECT_COLLABORATOR` across search, reports, activity feeds, and dashboards?
     - When a Project Creator is removed from a `RESTRICTED` project, should their creator access always terminate immediately (`PHX-019`)?

---

## 2. Deployment, Hosting & Architecture Decisions

6. **Web Hosting Target: Docker VPS vs Cloudflare Workers / OpenNext (`PHX-037`)**
   - **Question**: Is `web-frontend` intended to deploy to Cloudflare Workers (`open-next.config.ts`, `wrangler.jsonc`), or to a standard Node/Docker server alongside the backend?
   - **Context**: `web-frontend/package.json` specifies `next ^16.5.1` & `react ^19.3.1`, installed `node_modules` has `next 14.2.35` & `react 18.3.1`, and `@opennextjs/cloudflare` is missing (causing TS errors in `open-next.config.ts`).

7. **Minimum Safe Initial Launch Scope (§36 Q17)**
   - **Question**: Does the Founder want to launch Web **Core Tasks + Projects + Basic Attendance (without Payroll Finalization / Mobile App Stores)** first once Gate A & Gate B fixes land, holding Payroll + Mobile Native (`APK`/`IPA`) + Field GPS for Phase 2 release?

8. **Redundant Product Modules Consolidation (`PHX-037`, `PHX-038`)**
   - **Question**: Confirm deprecation/merger of:
     - Dual reporting layers (`Reports` + `ProductivityViews` vs `Analytics`).
     - Dual billing portals (`portal.service.ts` vs `modular-portal.service.ts`).
     - Legacy unused Web `src/lib/api-client.ts` and mobile parity registry claims for unbuilt integrations (`Slack` in `featureParityRegistry.ts:331-335`).

9. **Meta WhatsApp Business API Verification (`Report 11`)**
   - **Question**: Confirm the approved Meta Cloud / IntellixAPI production WABA account, webhook verification secrets, and 24-hour session vs template billing policy in staging before enabling automated customer WhatsApp alerts.

---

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
