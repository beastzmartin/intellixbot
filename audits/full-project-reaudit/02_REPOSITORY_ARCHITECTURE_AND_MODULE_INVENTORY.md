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
