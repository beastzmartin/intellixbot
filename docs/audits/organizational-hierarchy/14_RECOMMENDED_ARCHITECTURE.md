# 14 — Recommended Target Enterprise Hierarchy & RBAC Architecture

This specification defines the **Proposed Target Architecture** addressing all `HIER-001` through `HIER-030` findings without breaking backwards compatibility or over-engineering existing functional subsystems (`Approvals v2`, `Ideas`, `ReportScopeService`).

---

## 1. Mermaid Diagram #9 — Proposed Unified Organizational & Workspace Hierarchy

```mermaid
flowchart TD
    PA["Platform Admin Plane (PlatformAdminGuard + Explicit SupportAccessGrant)"] -. "Zero automatic tenant access" .-> Org

    subgraph Org["Organization Tenant (ownerId, OrganizationMembership)"]
        WS["Workspace (workspaceId, ownerId, WorkspaceMembership)"]
        WS --> Dept["Department Tree (parentDepartmentId, same-workspace enforced, DepartmentRoleAssignment)"]
        Dept --> Team["Team (workspaceId + optional departmentId + parentTeamId + leadUserId + TeamMember) [Fixes HIER-009]"]
        Dept --> Emp["Employee & Reporting Graph (Single Primary reportingManagerId + SECONDARY_MANAGER + TEAM_LEAD) [Fixes HIER-005/011]"]
        Team --> Emp
        Team -. "Or explicit cross-dept Teams" .- Emp
        WS --> Proj["Project (PUBLIC / RESTRICTED / PRIVATE + ProjectMember + Department Inheritance)"]
    end
```

### Key Architectural Corrections vs Current State
1. **Unify `Team` Under Workspaces (`HIER-009`)**: Add optional `workspaceId`, `departmentId`, and `parentTeamId` to `Team` (retaining `organizationId` compatibility) OR make `Team` a workspace-scoped structural unit linked to `Department` and `TeamMember`. Enforce `visibility === 'PRIVATE'` checks on `TeamsService` reads and enum validation on team member roles.
2. **Separate Organizational Containment From Reporting Lines**:
   - **Organizational Scope (`DEPARTMENT`)**: User's `DepartmentMember` + led `Department` subtrees (`WITH RECURSIVE`).
   - **Team & Reporting Scope (`TEAM`)**: User's led `Team`s (`TeamMember`) + **transitive reporting subtree** (`WITH RECURSIVE` across `Employee.reportingManagerId` and optional `TEAM_LEAD` edges) — clearly distinct from `DEPARTMENT`!

---

## 2. Mermaid Diagram #10 — Proposed Zero-Bypass RBAC & Task Access Pipeline

```mermaid
flowchart TD
    Req["HTTP / Socket.IO / AI / MCP / Automation Request"] --> Auth["JwtAuthGuard / McpTokenAuth + Active Membership Check"]
    Auth --> Ceiling{"Org Inheritance Check [Fixes HIER-008]"}
    Ceiling -- "Non-Member Org Owner/Admin" --> ExplicitOrPolicy["Evaluate Org Policy WITHOUT granting OWNER_ONLY_PERMISSIONS & WITH exact rp.scope"]
    Ceiling -- "Active WorkspaceMember" --> Cache["Redis / Memory SecurityContext (Invalidated synchronously on ALL Dept/Hierarchy/Role mutations) [Fixes HIER-012]"]

    Cache --> RBAC["AuthorizationService.assertPermission(userId, perm, ctx)"]
    RBAC --> ResourcePolicy["Central Resource Access Policy Layer"]

    subgraph Policies["Unified Server-Authoritative Policy Guards"]
        P1["TaskAccessService.assertCanAccess(task, action) [Fixes HIER-001, HIER-010]"]
        P2["ProjectAccessService.assertProjectAction() (Sync createdBy + scopedProjectSet + full 12-action intersection) [Fixes HIER-014, HIER-017]"]
        P3["HrScopeService.getVisibleUserIdsForScope(transitive=true) [Fixes HIER-003, HIER-005]"]
        P4["Activity & Checklist Filter = Accessible Projects INTERSECT Task Scope [Fixes HIER-001, HIER-002]"]
    end

    ResourcePolicy --> Policies
```

---

## 3. Mermaid Diagram #11 — Proposed Reporting Graph & Transitive Subordinate Resolver

```mermaid
flowchart LR
    Write["Employee / Hierarchy / Provisioning / Invite Write"] --> GraphCheck["ReportingGraphService.assertAcyclicAndInWorkspace() [Fixes HIER-011, HIER-018]"]
    GraphCheck -- "Checks self-ref + UNION cycle across Primary, SECONDARY_MANAGER & TEAM_LEAD edges + Active WS check" --> Save["Persist Employee & WorkspaceMembership in Single Transaction"]
    Save --> Invalidate["authz.invalidateAndNotify(workspaceId, affectedSubtreeUserIds)"]

    Read["Scoped Query (HR Docs, Attendance, Tasks, Reports, Workload)"] --> Resolver["ReportingGraphService.getSubordinateUserIds(wsId, actorId, depthLimit)"]
    Resolver --> CTE["PostgreSQL WITH RECURSIVE reporting_tree AS (direct UNION secondary/team_lead WHERE NOT cycle)"]
    CTE --> ScopedSet["Returns Exact Transitive Direct + Indirect Subordinates [Fixes HIER-005]"]
```

---

## 4. Mermaid Diagram #12 — Proposed Notification & Real-Time Security Pipeline

```mermaid
flowchart TD
    Tx["Domain Transaction (Tasks, Projects, HR, Approvals)"] --> OutboxTx["OutboxService.recordEvent(..., tx) — ALWAYS persisted PENDING inside Tx or transactional retry wrapper [Fixes HIER-022]"]
    OutboxTx --> Canonical["Normalize EventKey (Dots canonical e.g. task.status.changed; Startup Assertion vs Registry!) [Fixes HIER-006]"]
    Canonical --> Recip["NotificationRecipientService: Active WS Member + role.key ADMIN check (PRIVATE proj requires explicit membership!) + empty [] guest check [Fixes HIER-014, HIER-022]"]
    OutboxTx --> RT["RealtimeGateway + SubscriptionService"]
    RT --> SubCheck["SubscriptionService: Enforce TASK_READ + TaskAccessService on non-project tasks & DEPARTMENT_VIEW on departments [Fixes HIER-013]"]
    RT --> Evict["Scoped Room Names: ws:{wsId}:project:{id} & ws:{wsId}:task:{id} -> Exact workspace/project eviction without cross-WS blast [Fixes HIER-013]"]
```

---

## 5. Summary of Target Architectural Modules to Introduce (During Implementation Phase)

1. **`HierarchyGraphService`** (Shared Core Service):
   - Single PostgreSQL recursive CTE for reporting subtree (`primary`, `secondary`, `team_lead`), preventing cycles across all edge types and enforcing workspace membership on every `reportingManagerId`.
   - Single cache invalidation hook calling `AuthorizationService.invalidateAndNotify()`.
2. **`TaskAccessService`** (Shared Domain Policy Guard):
   - Shared across `TasksService` (`getTask`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `updateTask`, `createSubtask`, `bulkOperations`), `ChecklistsService.listReviewQueue`, `ActivityFeedService.getWorkspaceActivity`, `AnalyticsService.getOperationalInsights`, `FilesController` (`TASK_ATTACHMENT` / `EMPLOYEE_DOCUMENT`), and `SubscriptionService.verifyTaskAccess`.
3. **Canonical Notification EventKey Registry Validation**:
   - Eliminate all dot-vs-underscore drift; reject unrecognized `eventKey` dispatches in test/dev startup checks.
4. **Canonical `Workspace` + `Organization` Cascade Lifecycle Service**:
   - Atomic offboarding / suspension coordinator clearing `WorkspaceMembership`, `Employee` operational reporting links, `DepartmentRoleAssignment`, `ProjectRoleAssignment`, `ApprovalStageApprover` seats, and scoped Socket.IO rooms.
