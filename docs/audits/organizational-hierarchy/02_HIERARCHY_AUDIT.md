# 02 — Organizational Hierarchy & Reporting Structure Audit

## 1. Mermaid Diagram #3 — Reference Target vs Current Implemented Hierarchy

```mermaid
flowchart TD
    subgraph Ref["Reference Organizational Structure"]
        SA1["Platform Super Admin"] --> OA1["Organization Owner / Org Admins"]
        OA1 --> WSA1["Workspace A"]
        WSA1 --> D1["Department: Sales (Department Head)"]
        D1 --> TM1["Team / Manager"]
        TM1 --> TL1["Team Leader"]
        TL1 --> EA1["Employee A & Employee B"]
    end

    subgraph Cur["Actual Intellix.bot Implementation"]
        PA2["PlatformAdmin (Separate Table)"] -. "No direct tenant inheritance" .-> Org2["Organization (ownerId, OrganizationMembership)"]
        Org2 --> Team2["Team / TeamMember (ORG-ONLY! No WS, No Dept, No RBAC link)"]
        Org2 --> WS2["Workspace (WorkspaceMembership)"]
        WS2 --> Dept2["Department Tree (parentDepartmentId, max depth 5) + DepartmentRoleAssignment (HEAD, MANAGER, TEAM_LEAD...)"]
        WS2 --> Emp2["Employee (1 primary reportingManagerId)"]
        Emp2 --> Rel2["EmployeeReportingRelationship (SECONDARY_MANAGER, TEAM_LEAD)"]
        Dept2 -. "NOT linked" .- Team2
    end
```

---

## 2. Structural Relationship Evaluation

| Requirement | Actual Code Reality | Verdict | Evidence |
|---|---|---|---|
| **Organization -> Workspace** | `Workspace.organizationId` links workspace to `Organization`. Org membership does NOT automatically create `WorkspaceMembership`. | **PARTIAL (`HIER-008`)** | `OrganizationsService.createOrganizationWorkspace:585` sets `ownerId: userId`; `UserContextService` lists workspaces only via `ownerId` or `WorkspaceMembership`. |
| **Workspace -> Department -> Sub-departments** | `Department` has `workspaceId`, `parentDepartmentId`, `managerId`, `DepartmentMember`, `DepartmentRoleAssignment`. | **PASS WITH LIMITS (`HIER-019`)** | `DepartmentsService` enforces depth `<= 5`, `HierarchyService` walks up to `chain.length < 10`, `ReportScopeService` uses unbounded recursive CTE. |
| **Department -> Team -> Employee** | **BROKEN.** `Team` exists ONLY under `Organization` (`organizationId`). `Team` has NO `workspaceId`, NO `departmentId`, NO `parentTeamId`. | **FAIL (`HIER-009`)** | `backend/prisma/schema.prisma` (`Team` model) & `teams.service.ts`. |
| **Multi-team membership** | An `Organization` user can join multiple `Team`s (`TeamMember`), and a workspace user can belong to multiple `Department`s (`DepartmentMember`). | **PARTIAL** | `DepartmentMember` multi-dept membership works (`syncProjectsForDepartment`); `TeamMember` has no operational impact on RBAC/Tasks/HR. |
| **Different roles per workspace** | `WorkspaceMembership` stores `(workspaceId, userId, roleId)`. Each workspace has its own `Role` records. | **PASS** | `schema.prisma`, `AuthorizationService.can()`. |
| **Multi-tier managers (Manager has Manager)** | Stored in `Employee.reportingManagerId` & resolved 2 hops only in `ApproverResolverService` (`MANAGERS_MANAGER`). | **PARTIAL (`HIER-005`)** | `EmployeesService`, `ReportScopeService`, & `AuthorizationService` inspect ONLY **1-hop** direct reports (`reportingManagerId: actorId`). |
| **Direct & indirect subordinate resolution** | **BROKEN.** Direct reports (1-hop) resolve in HR/Reports/Authorization; **indirect reports (2+ hops) NEVER resolve** outside `ApproverResolverService.MANAGERS_MANAGER` lookup. | **FAIL (`HIER-005`)** | `employees.service.ts:58-81`, `report-scope.service.ts:221-224`, `authorization.service.ts` (`managedTeamScope`). |
| **Self-reporting & circular loops** | Self-reporting blocked in `HierarchyService` & `EmployeesService`. Cycles checked on `reportingManagerId` in `HierarchyService.savePerson`, **skipped** on `secondaryManagerId`, `teamLeadId`, `EmployeesService.createOrLinkEmployee`, and `applyManagedScopes`. | **PARTIAL (`HIER-011`)** | `hierarchy.service.ts:178-214`, `employees.service.ts:165`. |
| **Orphaned records on removal/suspension** | `OrganizationsService.suspendMember`/`removeMember` leave `WorkspaceMembership` active; `WorkspacesService.removeMember` leaves subordinates pointing to removed `reportingManagerId` & leaves `EmployeeReportingRelationship`, `DepartmentRoleAssignment`, `ProjectRoleAssignment`. | **FAIL (`HIER-007`)** | `organizations.service.ts:462-542`, `workspaces.service.ts`. |
| **Cross-organization leakage** | Cross-org access is largely isolated by `workspaceId`/`organizationId` filters, EXCEPT `DepartmentsService.updateDepartment:591-593` omits checking `parentDepartmentId` belongs to `dept.workspaceId`, and `AutomationsService` `ROUND_ROBIN` counts `taskAssignment` globally across all workspaces. | **PARTIAL (`HIER-015`, `HIER-019`)** | `departments.service.ts:591-593`, `automations.service.ts:705`. |
| **Hierarchy propagation & cache invalidation** | `DepartmentsService` member changes sync `ProjectAccessService.syncProjectsForDepartment`, but `DepartmentsService` and `HierarchyService` mutations NEVER invalidate `AuthorizationService` caches (`secCtxCache`/`matrixCache`). | **PARTIAL (`HIER-012`)** | `departments.service.ts`, `hierarchy.service.ts`. |

---

## 3. Detailed Findings

### `HIER-005` — Transitive Subordinate Hierarchy Missing Across HR, Reporting, & Scoped Queries
- **Severity**: **CRITICAL**
- **Affected Components**: `EmployeesService.getVisibleUserIdsForScope`, `ReportScopeService.structure`, `AuthorizationService.resolveUserSecurityContext`
- **Root Cause**: Reporting manager visibility queries execute a single-hop lookup (`where: { workspaceId, reportingManagerId: actorId }`) rather than a recursive CTE or BFS traversal across the `Employee.reportingManagerId` and `EmployeeReportingRelationship` graph.
- **Evidence**:
  - `backend/src/modules/hr/services/employees.service.ts:58-81`: `getVisibleUserIdsForScope` queries direct `reportingManagerId: actorId` only and ignores indirect reports, `SECONDARY_MANAGER`, and `TEAM_LEAD` records.
  - `backend/src/modules/reports/center/report-scope.service.ts:206-225`: Uses `WITH RECURSIVE mine AS (...)` for departments, yet runs flat `this.db.employee.findMany({ where: { workspaceId, reportingManagerId: userId, deletedAt: null } })` for reporting lines.
- **Security / Operational Impact**: Middle and upper managers (`VP -> Manager -> Team Lead -> Employee`) holding `TEAM`-scoped permissions cannot view, report on, or manage indirect subordinates' tasks, attendance, or leave requests, forcing admins to over-grant `PermissionScope.ALL`.
- **Remediation**: Introduce a cycle-safe recursive subordinate resolver service (with `Set<string>` / SQL `WITH RECURSIVE ... UNION` and configurable depth cap) shared by `AuthorizationService`, `EmployeesService`, `ReportScopeService`, and `WorkloadService`, optionally parametrizing direct vs transitive vs secondary manager edges.
- **Acceptance Criteria**: In a 4-level reporting chain (`A -> B -> C -> D`), `A` resolves `[B, C, D]` as subordinates; circular test graphs terminate cleanly without infinite recursion.

---

### `HIER-007` — Org/Workspace Membership Suspension & Removal Leaves Orphaned Hierarchy References
- **Severity**: **CRITICAL**
- **Affected Components**: `OrganizationsService.suspendMember`, `OrganizationsService.removeMember`, `WorkspacesService.removeMember`
- **Root Cause**: Lifecycle transitions at the Organization or Workspace boundary fail to cascade across subordinate workspace memberships, HR employee status, reporting edges, and role assignment tables.
- **Evidence**:
  - `backend/src/modules/organizations/services/organizations.service.ts:441-554`: `suspendMember` (462-465) and `removeMember` (530-542) only update/delete `organizationMembership` (plus `teamMember.deleteMany` on removal) and never suspend/remove org `WorkspaceMembership` rows, never update `Employee`, and never call `authz.invalidatePermissionCache`.
  - `WorkspacesService.removeMember`: Leaves subordinates' `Employee.reportingManagerId` / `WorkspaceMembership.reportingManagerId` pointing to the removed user, as well as stale rows in `EmployeeReportingRelationship`, `DepartmentRoleAssignment`, and `ProjectRoleAssignment` (pending `ApprovalStageApprover` seats are only cleaned asynchronously every 30s by `ApprovalWorkerService.tick()`).
- **Security / Operational Impact**: A user removed or suspended from an Organization continues operating inside the Organization's Workspaces with intact credentials and active workspace tokens; subordinates end up reporting to non-existent/deactivated managers, stalling manager-based approvals until blocked/escalated.
- **Remediation**: Wrap org suspend/remove in transactions cascading to org `WorkspaceMembership`s, trigger immediate `AuthorizationService.invalidateAndNotify`, run `ApprovalWorkerService` seat repair synchronously on removal, and reassign/clear dangling `reportingManagerId` and role-assignment rows (with mandatory warning/reassignment preview).
- **Acceptance Criteria**: Suspending or removing a user at Organization level immediately blocks their access to all org workspaces and ejects active Socket.IO workspace rooms; removing a workspace manager cleanly clears/reassigns subordinate reporting edges.

---

### `HIER-009` — Orphaned `Team`/`TeamMember` Entity vs Inconsistent `PermissionScope.TEAM` Semantics
- **Severity**: **HIGH**
- **Affected Components**: `backend/prisma/schema.prisma` (`Team`, `TeamMember`), `TeamsService`, `TasksService`, `EmployeesService`, `WorkloadService`, `ReportScopeService`
- **Root Cause**: `Team` was modeled strictly under `Organization` (`organizationId`) with no link to `Workspace`, `Department`, or `PermissionKey`, so downstream modules improvised divergent interpretations of `PermissionScope.TEAM`:
  - `TasksService.applyFacetFiltersSortCountsAndPaginate:6340-6349`: Treats `TEAM` and `DEPARTMENT` identically as `myDeptSet` (Department membership).
  - `EmployeesService.getVisibleUserIdsForScope:58-81`: Treats `TEAM` as 1-hop `reportingManagerId` (ignoring `Department` and `TeamMember`), and `DEPARTMENT` as managed departments.
  - `WorkloadService.workloadLimit:47-54` & `ReportScopeService.scopeCondition:362-370`: Merge BOTH `managedTeamScope` AND `managedDepartmentIds` for BOTH `TEAM` and `DEPARTMENT` scopes!
  - `TeamsService.listTeams:72-81` & `getTeam:85-107`: Only assert org `TEAM_READ` and never enforce `visibility === 'PRIVATE'` membership; `updateTeamMemberRole:279-299` accepts unvalidated raw `role: string`.
- **Impact**: Enterprise tenants creating org `Team`s find they have zero effect on task access, approvals, HR, or RBAC, while `PermissionScope.TEAM` grants unexpected department-wide visibility in Tasks/Workload/Reports.
- **Remediation**: Either bind `Team` to `workspaceId` (+ optional `departmentId` & `parentTeamId`) and resolve `PermissionScope.TEAM` cleanly to reporting-tree + led-teams (`TeamMember`), OR formally deprecate org-only `Team`s and standardize `TEAM` = reporting subtree (`reportingManagerId` + `TEAM_LEAD`) distinct from `DEPARTMENT` = department tree.
- **Acceptance Criteria**: Consistent definition of `TEAM` vs `DEPARTMENT` scope documented and enforced identically across Tasks, HR, Workload, Dashboards, and Reports; `PRIVATE` teams enforce membership checks.

---

### `HIER-011` — Incomplete Cycle Prevention Across Multi-Edge Reporting Relationships
- **Severity**: **HIGH**
- **Affected Components**: `HierarchyService.savePerson`, `EmployeesService.createOrLinkEmployee`, `AccountProvisioningService`, `InvitationsService.applyManagedScopes`
- **Root Cause**:
  - `backend/src/modules/approvals/hierarchy/hierarchy.service.ts:178-214`: `savePerson` validates cycles only on `reportingManagerId`, omitting cycle checks across `secondaryManagerId` and `teamLeadId`.
  - `backend/src/modules/hr/services/employees.service.ts:165`: `createOrLinkEmployee` fails to call `assertNoReportingCycle`.
  - `AccountProvisioningService` / `InvitationsService` `applyManagedScopes` allow setting both a user's `reportingManagerId` and `reportingUserIds` without verifying graph acyclicity across existing edges.
- **Impact**: Circular reporting loops (`A -> B -> A` via secondary/team-lead or bulk provisioning) can corrupt future transitive traversals and approver chains.
- **Remediation**: Extract a centralized `ReportingGraphService.assertAcyclicEdge(workspaceId, userId, managerIds[])` validating the union graph of primary, secondary, and team-lead edges before any write in `EmployeesService`, `HierarchyService`, `AccountProvisioningService`, and `InvitationsService`.
- **Acceptance Criteria**: Attempts to introduce `A -> B -> C -> A` across any combination of primary, secondary, or team-lead manager edges throw `400 VALIDATION_FAILED / REPORTING_CYCLE_DETECTED`.

---

### `HIER-012` — Stale RBAC & Security Context Caches After Department & Hierarchy Mutations
- **Severity**: **HIGH**
- **Affected Components**: `DepartmentsService`, `HierarchyService`, `AuthorizationService`
- **Root Cause**: `DepartmentsService` (`updateDepartment`, `assignManager`, `addMember`, `removeMember`, `updateMemberRole`) and `HierarchyService` (`savePerson`, `saveDepartment`) mutate `managedDepartmentIds`, `departmentIds`, and `managedTeamScope` cached inside `AuthorizationService.secCtxCache` and `matrixCache` (15-second TTL) without calling `authz.invalidatePermissionCache()` or `authz.invalidateAndNotify()`.
- **Impact**: Removed department managers, demoted team leads, or transferred employees retain stale department/team visibility scopes in caches (and active WebSocket clients do not receive `permissions.changed` context reloads).
- **Remediation**: Inject `AuthorizationService` into `HierarchyService` and ensure both `DepartmentsService` and `HierarchyService` invoke `invalidatePermissionCache(workspaceId, affectedUserId)` (and emit `permissions.changed` with appropriate reason) on every membership, manager, or reporting line change.
- **Acceptance Criteria**: Changing a department manager or reporting manager invalidates `secCtxCache` immediately and triggers UI permission/scope refresh within the next request cycle.

---

### `HIER-018` — Employee `reportingManagerId` Cross-Workspace Validation Gap
- **Severity**: **HIGH**
- **Affected Components**: `EmployeesService.updateEmployee`, `EmployeesService.createOrLinkEmployee`
- **Root Cause**: `employees.service.ts:257` (`updateEmployee`) does not verify that the supplied `reportingManagerId` belongs to an `ACTIVE` `WorkspaceMembership` inside the exact `workspaceId` (excluding `EXTERNAL_CLIENT`), and `createOrLinkEmployee` skips `assertNoReportingCycle`.
- **Impact**: An employee could be linked to a deactivated user or user outside the workspace's active employee pool, breaking manager-based routing.
- **Remediation**: Validate target `reportingManagerId` against active internal `WorkspaceMembership` + non-deleted `Employee` in `workspaceId` on both create and update.

---

### `HIER-019` — Hardcoded Hierarchy Depth Caps & Missing Workspace Check on Department Reparenting
- **Severity**: **MEDIUM**
- **Affected Components**: `DepartmentsService`, `HierarchyService`
- **Root Cause**:
  - `backend/src/modules/departments/services/departments.service.ts:58`: Hardcodes `depth > 5` (`DEPARTMENT_MAX_DEPTH_EXCEEDED`).
  - `backend/src/modules/departments/services/departments.service.ts:591-593`: `updateDepartment` does NOT verify `parentDepartmentId` belongs to `dept.workspaceId` and has `deletedAt: null`, allowing cross-workspace parent department references!
  - `backend/src/modules/approvals/hierarchy/hierarchy.service.ts:150`: Hardcodes `chain.length < 10` on reporting chains.
- **Impact**: Cross-workspace department reparenting corrupts recursive department CTEs (`ReportScopeService`) and org charts; depth caps (`> 5` / `< 10`) are unconfigurable and misaligned across services.
- **Remediation**: Immediately enforce `parentDept.workspaceId === dept.workspaceId && !parentDept.deletedAt` in `DepartmentsService.updateDepartment`, and extract configurable/documented depth bounds into a shared hierarchy constant.

---

### `HIER-026` — Inconsistent Secondary Department Resolution & Duplicate Bulk Action Call
- **Severity**: **MEDIUM**
- **Affected Components**: `ApproverResolverService.departmentsFor`, `TasksService.bulkOperations`
- **Root Cause**:
  - `ApproverResolverService.departmentsFor:108-111`: Uses `workspaceMembership.departmentId` with fallback to oldest `DepartmentMember` (`joinedAt: asc`), whereas `EmployeesService.getVisibleUserIdsForScope` uses `Employee.departmentId`, `Department.managerId`, and `DepartmentRoleAssignment`, and `TasksService.resolveUserDepartmentIds:6154-6166` queries `DepartmentMember` + `Employee.departmentId`. Multi-department employees can have out-of-sync primary department state across tables.
  - `TasksService.bulkOperations:7057-7058`: Calls `await this.removeAssignee(userId, t.id, dto.removeAssigneeId)` **twice** identically on adjacent lines.
- **Remediation**: Canonicalize user department membership resolution into a shared helper and remove the duplicate line in `tasks.service.ts:7058`.
