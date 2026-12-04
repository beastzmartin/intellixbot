# 01 — Current System Architecture & Dependency Map

## 1. Platform Overview

Intellix.bot is structured as a three-client enterprise SaaS monorepo backed by a NestJS modular monolith and PostgreSQL via Prisma ORM:

- **`backend/`**: NestJS application containing **62 controller files** exposing **1,121 HTTP route handlers**, WebSocket `/realtime` gateway (`Socket.IO`), background schedulers (`OutboxService`, `ApprovalWorkerService`, `NotificationDeliveryService`, `TasksService` recurrence tick, `ReportsService` scheduled reports), and `DevFallbackStore` for offline local execution when PostgreSQL is unavailable.
- **`backend/prisma/`**: **`schema.prisma` (6,671 lines, 256 models)** governed by **35 migration folders**.
- **`contracts/api/openapi.json`**: Generated OpenAPI contract (**1,341,034 bytes**).
- **`web-frontend/`**: Next.js 14 App Router application with `AuthContext`, `WorkspaceContext`, `ModuleContext`, `RouteAccessGate`, `RealtimeProvider`, and Super Admin console (`/super-admin`).
- **`mobile-frontend/`**: React Native 0.76.5 application with `WorkspaceContextStore`, declarative `CAPABILITIES` map (`230` permission keys synchronized with backend), `RealtimeClient`, and `OutboxQueue` offline FIFO mutation queue.

---

## 2. Mermaid Diagram #1 — Module Dependency Map (Hierarchy & Permissions)

```mermaid
flowchart TD
    Auth["AuthModule (JwtAuthGuard, SessionService, RestrictedScopeService)"] --> UserCtx["UserContextService (/me/context, switchWorkspace)"]
    Auth --> RBAC["RbacModule (AuthorizationService, PermissionGuard, RolesService)"]
    Platform["SaaS PlatformAdminGuard (Separate PlatformAdmin/PlatformRole)"] -. "SupportAccessGrant (Read-Only)" .-> Workspaces

    RBAC --> Orgs["OrganizationsModule (OrgMembership, Teams)"]
    RBAC --> Workspaces["WorkspacesModule (WorkspaceMembership, AccessPolicy, TeamAccessService)"]
    RBAC --> Depts["DepartmentsModule (Department, DepartmentMember, DeptRoleAssignment)"]
    RBAC --> Invites["Invitations & People (InvitationsService, AccountProvisioningService, PeopleDirectoryService)"]
    RBAC --> HR["HrModule (EmployeesService, AttendanceService, LeaveService)"]
    RBAC --> Hierarchy["HierarchyService (/org-chart, /hierarchy/person)"]

    Depts --> Projects["ProjectsModule (ProjectAccessService, ProjectsService, ProjectCollaborationService)"]
    Workspaces --> Projects
    RBAC --> Projects

    Projects --> Tasks["TasksModule (TasksService, TaskUnifiedService, TaskCompletionEngineService)"]
    Depts --> Tasks
    RBAC --> Tasks
    AiCreator["AiTaskCreatorService (AI + Voice -> TaskUnifiedService)"] --> Tasks
    Mcp["McpServerService (MCP Bearer Token -> Tasks/Projects/Ideas/Reports)"] --> Tasks

    Tasks --> Checklists["ChecklistsService"]
    Tasks --> Approvals["ApprovalsModule (ApproverResolverService, ApprovalEngineService, ApprovalGateService)"]
    Hierarchy --> Approvals
    Depts --> Approvals
    HR --> Approvals

    Tasks --> Outbox["EventsModule (OutboxService)"]
    Approvals --> Outbox
    Projects --> Outbox
    HR --> Outbox

    Outbox --> Automations["AutomationsService (Direct Prisma mutations on ASSIGN_USER)"]
    Outbox --> NotifEngine["NotificationEngineService -> NotificationRecipientService -> NotificationDeliveryService"]
    Outbox --> Realtime["RealtimeGateway + SubscriptionService (Socket.IO /realtime)"]

    Tasks --> Reports["Report Center (ReportScopeService -> ReportQueryService)"]
    Depts --> Reports
    Projects --> Reports
    HR --> Reports
    Tasks --> Analytics["AnalyticsService & DashboardStatisticsService & ActivityFeedService"]
```

---

## 3. Mermaid Diagram #2 — Current Multi-Tenant & Workspace Architecture

```mermaid
flowchart LR
    subgraph Platform["Platform Layer (Isolated Security Plane)"]
        PA["PlatformAdmin (PLATFORM_OWNER, SUPER_ADMIN, SUPPORT_ADMIN, etc.)"]
    end

    subgraph OrgA["Organization A (ownerId, OrganizationMembership)"]
        OrgTeam["Team & TeamMember (Org-scoped ONLY - Orphaned from Workspaces & RBAC)"]
        WS1["Workspace A1 (ORGANIZATION, ownerId, WorkspaceMembership, Department Tree <=5 depth)"]
        WS2["Workspace A2 (ORGANIZATION, WorkspaceMembership, Department Tree)"]
        Client["Client & ProjectClient (External Portal Users, accountType = CLIENT_EXTERNAL)"]
    end

    subgraph Personal["Personal Space"]
        PWS["Personal Workspace (type = PERSONAL, ownerId, single-user)"]
    end

    OrgA --> WS1
    OrgA --> WS2
    WS1 -. "ProjectClient (Client Portal Only)" .-> Client
    PA -. "Explicit Customer-Approved SupportAccessGrant" .-> WS1
```

---

## 4. Core Architectural Patterns & Discrepancies Observed

### 4.1 Security Plane Separation
- **Platform Admin Plane**: Enforced via `PlatformAdminGuard` (`backend/src/modules/saas/platform/platform-admin.guard.ts`), completely separated from organization/workspace roles (`PlatformAdmin` + `PlatformRole`), requiring active MFA (unless `PLATFORM_ADMIN_MFA_OPTIONAL=true` in local dev), optional IP allowlist, and explicit customer-approved `SupportAccessGrant` (`support.service.ts`) before viewing limited read-only workspace metadata. Personal workspaces (`type = PERSONAL`) strictly forbid support access (`PERSONAL_WORKSPACE_PRIVATE`).
- **Tenant / Organization / Workspace Plane**: Enforced inside services via `AuthorizationService` (`can()`, `assertPermission()`, `getEffectiveScope()`, `resolveUserSecurityContext()`) and HTTP route-level `@UseGuards(JwtAuthGuard)` (+ `PermissionGuard` on controllers declaring `@RequirePermission`).
- **External Client Plane**: Handled by `RestrictedScopeService` + `ClientPortalService` + `WorkspaceMembership` exclusion (`CLIENT_EXTERNAL` accounts are blocked from internal task assignment by `TasksService.validateActiveInternalAssignees`).

### 4.2 Dual Fallback Execution (`DevFallbackStore`)
Many core services (`ProjectsService`, `ProjectAccessService`, `TasksService`, `TaskCompletionEngineService`, `ChecklistsService`, `DepartmentsService`, `ActivityFeedService`, `NotificationsService`, `DashboardStatisticsService`) catch PostgreSQL connection errors and fall back to an in-memory `DevFallbackStore`. Noticeably, several `DevFallbackStore` branches **do not mirror all Prisma authorization/validation logic** (e.g., `TasksService.createSubtask` skips validation in both, `TasksService.getTask` skips scope checks in both, `ActivityFeedService` serves unscoped workspace buffer items).

### 4.3 Critical Structural Mismatch: Two Sources of Truth for Hierarchy
| Hierarchy Dimension | Where Stored | Consumed By | Discrepancies |
|---|---|---|---|
| **Organization Membership** | `OrganizationMembership` (`roleId`) | `OrganizationsService`, `TeamsService`, `AuthorizationService.can()` (`ORG_INHERITED`) | Ignored by `UserContextService.getContext()`, `ProjectAccessService`, `custom-field-visibility.ts`. |
| **Workspace Membership** | `WorkspaceMembership` (`roleId`, `departmentId`, `reportingManagerId`, `memberType`, `scopedProjectIds`, `scopedTaskIds`) | Most modules | `reportingManagerId` also duplicated on `Employee`; primary dept duplicated across `WorkspaceMembership.departmentId`, `Employee.departmentId`, and `DepartmentMember`. |
| **Department Hierarchy** | `Department` (`parentDepartmentId`, `managerId`), `DepartmentMember`, `DepartmentRoleAssignment` | `DepartmentsService`, `ApproverResolverService`, `ReportScopeService`, `TasksService` | Depth hardcoded `> 5` in `DepartmentsService`, 10 hops in `ApprovalQueryService`, unlimited CTE in `ReportScopeService`. |
| **Team Entity** | `Team` (`organizationId`), `TeamMember` | `TeamsService` only | **Completely orphaned** from Workspaces, Departments, Tasks, HR, Approvals, and `PermissionScope.TEAM`. |
| **Reporting Line** | `Employee.reportingManagerId`, `WorkspaceMembership.reportingManagerId`, `EmployeeReportingRelationship` (`SECONDARY_MANAGER`, `TEAM_LEAD`) | `HierarchyService`, `EmployeesService`, `ApproverResolverService` | `EmployeesService` & `ReportScopeService` only read **1-hop** `reportingManagerId`; `SECONDARY_MANAGER`/`TEAM_LEAD` used by Approvals v2 but ignored by HR/Tasks/RBAC. |
