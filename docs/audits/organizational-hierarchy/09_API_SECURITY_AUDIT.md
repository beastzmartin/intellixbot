# 09 — API Surface & Endpoint Security Audit

## 1. Backend Controller & Route Guard Coverage

Across `backend/src/modules/`, there are **62 controller files** defining **1,121 HTTP route handlers** (`@Get`, `@Post`, `@Put`, `@Patch`, `@Delete`, `@All`).

### 1.1 Unauthenticated / Special-Auth Controllers (`@UseGuards` Audit)
Only **4 controllers** do not carry `@UseGuards(JwtAuthGuard)` or `@PlatformController`:

| Controller | Auth Mechanism | Verdict |
|---|---|---|
| `backend/src/modules/health/health.controller.ts` | Intentionally public health/readiness endpoints | **Expected / Safe** |
| `backend/src/modules/system/system.controller.ts` | Intentionally public `/system/info` metadata (`ATMP`) | **Expected / Safe** |
| `backend/src/modules/people/controllers/activation.controller.ts` | Account activation token & OTP verification flow (`/preview`, `/start`, `/verify`) | **Expected (Token-gated)** |
| `backend/src/modules/notifications/controllers/notification-webhooks.controller.ts` | Inbound Meta/WhatsApp (`x-hub-signature-256`) & Email (`x-email-signature`) HMAC webhook callbacks; `NotificationWebhookService` validates signatures | **Expected (Signature-gated)** |

*(Plus `IntegrationCallbacksController` in `public-integrations.controller.ts` handles OAuth state callbacks & WhatsApp signed webhooks, and `McpServerController` validates `Bearer itx_mcp_*` tokens with strict CORS Origin checking.)*

---

## 2. Critical & High Authorization Bypass Inventory

### 2.1 Unprotected Workspace Metadata Endpoint (`HIER-004` — CRITICAL)
- **File**: `backend/src/modules/workspaces/controllers/workspaces.controller.ts:188-196`
- **Code**:
  ```ts
  @Post(':workspaceId/settings/module-impact')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview Dependency Impact Before Disabling Workspace Modules' })
  async getModuleDisableImpact(
    @Param('workspaceId') workspaceId: string,
    @Body() body: { enabledModules: string[] },
  ) {
    return this.workspacesService.getModuleDisableImpact(workspaceId, body.enabledModules || []);
  }
  ```
- **Vulnerability**: Although `WorkspacesController` applies `@UseGuards(JwtAuthGuard)` at class level, this handler neither extracts `@CurrentUser('id')` nor calls `authz.assertPermission(userId, ...)`. Any authenticated user in the platform (even across organizations!) can probe any `workspaceId` UUID and inspect module dependency impacts/counts.

### 2.2 Workspace-Wide Arbitrary File Download (`HIER-004` — CRITICAL)
- **File**: `backend/src/modules/integrations/files.controller.ts:38-68, 122-203`
- **Vulnerability**: `assertNotIdeaFile` blocks only 4 `entityType` strings (`REPORT_FILE`, `PAYMENT_PROOF`, `PAYMENT_QR`, `IDEA_ATTACHMENT`). For ANY other `entityType` (`TASK_ATTACHMENT`, `EMPLOYEE_DOCUMENT`, `PROJECT_FILE`, `COMPLETION_PROOF`, `GENERAL`), `assertCanReadAsset` checks ONLY `PermissionKey.WORKSPACE_READ`! Any workspace member (including Guests or Employees restricted from HR/Private Projects) can call `GET /api/v1/files/assets/:assetId/download` or `/presigned-url` to read private files belonging to that workspace.

### 2.3 Horizontal & Scope-Bypass Endpoints (`HIER-001`, `HIER-002`, `HIER-003`, `HIER-016`, `HIER-020`)

| Endpoint / Method | Guarded By | Missing Authorization Layer | Finding |
|---|---|---|---|
| `GET /tasks/:taskId` (`TasksService.getTask`) | `JwtAuthGuard` + `TASK_READ` + `projectAccess` | Missing `getEffectiveScope(TASK_READ)` (`OWN`/`ASSIGNED`/`DEPT`) | `HIER-001` |
| `GET /tasks/:taskId/activity` (`TasksService.getTaskActivity`) | `JwtAuthGuard` + `TASK_READ` | Missing **BOTH** `projectAccess` (leaks `PRIVATE` projects!) **AND** `getEffectiveScope(TASK_READ)` | `HIER-001` |
| `GET /tasks/:taskId/comments` & `/attachments` | `JwtAuthGuard` + `TASK_READ` + `projectAccess` | Missing `getEffectiveScope(TASK_READ)` | `HIER-001` |
| `POST /tasks/:taskId/subtasks` (`TasksService.createSubtask`) | `JwtAuthGuard` + `TASK_CREATE` | Missing `projectAccess`, `validateActiveInternalAssignees`, `TASK_ASSIGN`, workload check | `HIER-010` |
| `GET /checklists/review-queue` (`ChecklistsService.listReviewQueue`) | `JwtAuthGuard` + `TASK_READ` | Missing `getAccessibleProjectIds()` & `getEffectiveScope(TASK_READ)` | `HIER-001` |
| `GET /workspaces/:wsId/activity` & `/export` (`ActivityFeedService`) | `JwtAuthGuard` + `ACTIVITY_VIEW` | Missing `getAccessibleProjectIds()` (`PRIVATE`/`RESTRICTED` leak!) & `TASK_READ` scope | `HIER-002` |
| `GET /hr/employees/:id/documents` & `download` | `JwtAuthGuard` + `EMPLOYEES_VIEW` | Missing `getVisibleUserIdsForScope()` | `HIER-003` |
| `POST /hr/attendance/:id/approve` | `JwtAuthGuard` + `ATTENDANCE_APPROVE` | Missing `getVisibleUserIdsForScope()` | `HIER-003` |
| `GET /hierarchy/person` (`HierarchyService.getPerson`) | `JwtAuthGuard` + `EMPLOYEES_VIEW` + `WORKSPACE_READ` | Missing `getVisibleUserIdsForScope()` | `HIER-003` |
| `GET /departments`, `/departments/:id`, `/members`, `/tasks`, `/reports`, `/activity` | `JwtAuthGuard` + `assertPermission(DEPARTMENT_*)` | Never calls `getEffectiveScope()` (ignores `TEAM`/`DEPARTMENT` scope) | `HIER-009` |
| `GET /analytics/insights`, `/departments/:id`, `/organizations/:id` | `JwtAuthGuard` + `ANALYTICS_READ` | `getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview` ignore `PRIVATE` projects & `PermissionScope` | `HIER-016` |
| `GET /organizations/:id/workspaces` | `JwtAuthGuard` + `ORGANIZATION_READ` | Returns `PRIVATE` org workspaces to Org `MEMBER`/`VIEWER` | `HIER-020` |
| `GET /teams`, `GET /teams/:id`, `PATCH /teams/:id/members/:mId` | `JwtAuthGuard` + `TEAM_READ` / `TEAM_MEMBERS_MANAGE` | Reads ignore `visibility === 'PRIVATE'` membership; member role update takes unvalidated raw `role: string` | `HIER-009` |

---

## 3. Platform Admin, MCP & Client Portal Isolation

- **Platform Admin Security (`PlatformAdminGuard`)**: Strong defense-in-depth—requires active `PlatformAdmin` record (`status: 'ACTIVE'`), mandatory MFA (unless `PLATFORM_ADMIN_MFA_OPTIONAL=true` in local dev only), session TOTP freshness check (`security.adminSessionHours`), optional IP allowlist (`PLATFORM_ADMIN_ALLOWED_IPS`), and explicit `@Can(PlatformPermission)` decorator. Support access to workspace telemetry uses read-only `SupportAccessGrant` requiring customer workspace approval (`SETTINGS_SECURITY`), blocking `PERSONAL` workspaces and excluding task titles, descriptions, files, and messages.
- **MCP Server (`McpServerService`)**: Token-hashed `itx_mcp_*` bearer auth; validates active `WorkspaceMembership`, non-deleted active `User`, `ACTIVE` workspace, origin allowlist, per-token rate limit, read/write access separation (`READ` vs `READ_WRITE`), and delegates tool execution through `TasksService`, `TaskUnifiedService`, `ProjectsService`, `IdeasService`, and `GeneratedReportsService`. *(Inherits `TasksService.getTask` `HIER-001` and `createTask` `HIER-010` behaviors.)*
- **Client Portal (`ClientPortalService`)**: Strictly locks external users (`CLIENT_EXTERNAL`) to `ProjectClient` rows where `clientPortalEnabled = true` and `status = 'ACTIVE'`, filtering tasks/comments/files to `CLIENT_VISIBLE` / `SELECTED_CLIENTS`.
