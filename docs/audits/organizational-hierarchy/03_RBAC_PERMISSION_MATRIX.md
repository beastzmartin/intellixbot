# 03 — RBAC Architecture & Complete Permission Matrix

## 1. Mermaid Diagram #4 — Current RBAC Evaluation & Role Hierarchy

```mermaid
flowchart TD
    Req["Incoming Request / Service Action"] --> Guard["JwtAuthGuard -> PermissionGuard / Service assertPermission()"]
    Guard --> OwnerCheck{"workspace.ownerId === actorId?"}
    OwnerCheck -- Yes --> AllowOwner["ALLOW ALL (PermissionScope.ALL, except restricted features/archived WS)"]
    OwnerCheck -- No --> MemCheck{"Active WorkspaceMembership (not expired)?"}

    MemCheck -- Yes --> Overrides["Load Role Permissions + Explicit UserPermissionOverride (ALLOW / DENY)"]
    MemCheck -- No --> OrgCheck{"workspace.organizationId exists?"}

    OrgCheck -- Yes --> OrgRole["Load Organization + OrgMembership"]
    OrgRole --> OrgOwner{"org.ownerId === actorId?"}
    OrgOwner -- Yes --> AllowOrgOwner["BYPASS: Returns TRUE / ALL Scope (Includes OWNER_ONLY_PERMISSIONS!) [HIER-008]"]
    OrgOwner -- No --> OrgMem["Has Org Perm rp.granted !== false? [Ignores rp.scope & TeamAccess!]"]

    Overrides --> DenyCheck{"Explicit DENY override?"}
    DenyCheck -- Yes --> Deny["FORBIDDEN (DENY wins over Role ALLOW)"]
    DenyCheck -- No --> RoleCheck{"Role granted !== false & scope !== NO_ACCESS?"}
    RoleCheck -- No --> Deny
    RoleCheck -- Yes --> ScopeCheck{"Individual Services call getEffectiveScope()? [Inconsistent: HIER-001/003]"}
```

---

## 2. Candidate Roles Evaluation vs Actual Implementation

| Candidate Role (Audit Prompt) | Exists in Code (`SystemRoleKey` / DB) | Actual Scope & Gaps |
|---|---|---|
| **Platform Super Admin** | `PlatformAdmin` + `PlatformRole` (`PLATFORM_OWNER`, `SUPER_ADMIN`, `SUPPORT_ADMIN`, `BILLING_ADMIN`, `TECH_ADMIN`, `SALES_ADMIN`, `AUDITOR`) | Implemented cleanly in `platform-permissions.ts` (`49` platform permissions). Separate from workspace RBAC. |
| **Organization Owner** | `org.ownerId` + Org `SystemRoleKey.OWNER` | Seeded. **Bug (`HIER-008`)**: `AuthorizationService.can()` & `computePermissionMatrix()` grant `org.ownerId` ALL permissions (including `OWNER_ONLY_PERMISSIONS`) on all org workspaces, bypassing `OWNER_ONLY` workspace restriction and failing if missing `WorkspaceMembership` in UI/Projects/CustomFields. |
| **Organization Admin** | Org `SystemRoleKey.ADMIN` | Seeded (`OWNER` minus `ORGANIZATION_DELETE`, etc.). Same `ORG_INHERITED` scope bypass in `can()` (`HIER-008`) and hidden org workspaces in `UserContextService`. |
| **Workspace Admin** | Workspace `SystemRoleKey.ADMIN` | Seeded (`10` workspace system roles). All permissions EXCEPT `OWNER_ONLY_PERMISSIONS` (`WORKSPACE_DELETE`, `ORGANIZATION_DELETE`, `WORKSPACE_TRANSFER_OWNERSHIP`, `WORKSPACE_SECURITY_RECOVERY`, `BILLING_MANAGE`, `SUBSCRIPTION_MANAGE`). Correctly blocked from `PRIVATE` projects unless member. |
| **Department Head** | Workspace `SystemRoleKey.DEPARTMENT_HEAD` (NOT seeded at Org level) | Seeded in workspaces (`DEPARTMENT` scope for tasks/employees/attendance/workload/reports, `ALL` for `TASK_READ`? Wait — let's verify exact scopes in Section 3 below!). Also `DepartmentRole.HEAD` / `MANAGER` per department (`DepartmentRoleAssignment`). |
| **Manager** | `SystemRoleKey.MANAGER` (Both Org & Workspace) | Seeded. `TEAM` scope on HR/Workload/Reports/Employees/Tasks (`TEAM` scope resolution is broken/inconsistent across modules: `HIER-005`, `HIER-009`). |
| **Team Leader** | **MISSING as `SystemRoleKey`** (`HIER-025`) | Exists ONLY as `DepartmentRole.TEAM_LEAD`, `EmployeeReportingRelationship.type = 'TEAM_LEAD'`, and `ProjectMember.role = 'TEAM_LEAD'`. No workspace role named `TEAM_LEADER`. |
| **Project Manager** | Workspace `SystemRoleKey.PROJECT_MANAGER` (NOT seeded at Org level) | Seeded. `SELECTED_PROJECTS` scope for tasks/projects/workload/reports, **but `OWN` scope for `EMPLOYEES_VIEW`** vs `TEAM` for `WORKSPACE_MEMBERS_READ` (`HIER-021`). |
| **HR Manager** | Workspace `SystemRoleKey.HR_MANAGER` (NOT seeded at Org level) | Seeded with `ALL` on `EMPLOYEES_*`, `ATTENDANCE_*`, `LEAVE_*`, `DEPARTMENT_VIEW`. |
| **Employee** | Workspace `SystemRoleKey.MEMBER` (Org & Workspace) | Seeded (`TEAM`/`DEPARTMENT`/`ASSIGNED`/`OWN` depending on TeamAccess settings; `TASK_CREATE` without `TASK_ASSIGN` — `HIER-010`). |
| **Project Collaborator** | `SystemRoleKey.PROJECT_COLLABORATOR` | Restricted member type (`memberType = 'PROJECT_COLLABORATOR'`), `SELECTED_PROJECTS` only (`evaluateBatchPermissions` bug in `HIER-014`). |
| **Viewer** | `SystemRoleKey.VIEWER` | Read-only baseline role; still has `ORGANIZATION_READ` exposing `PRIVATE` org workspace list (`HIER-020`). |
| **Guest** | `SystemRoleKey.GUEST` | Scoped read/comment via `scopedProjectIds`/`scopedTaskIds` & `expiresAt`; `TeamAccessService` permanently excludes Guests/Collaborators. |
| **Custom Role** | `Role` (`isSystemRole = false`, `workspaceId`) | Supported via `RolesService` (`createRole`, `updateRolePermissions`, `duplicateRole`) + `validateDelegationCeiling()` + Web `RolesPermissionsPanel`. Missing from Mobile UI (`HIER-023`). |

---

## 3. Actual Permission Matrix (Observed From `permissions.constant.ts`, Controllers & Services)

> **Scope Legend**: `ALL` = Entire Workspace · `DEPT` = `DEPARTMENT` · `TEAM` = `TEAM` · `PROJ` = `SELECTED_PROJECTS` · `ASSGN` = `ASSIGNED` · `OWN` = `OWN` · `NO` = `NO_ACCESS` / Not Granted · `UI` = Frontend Visibility · `API` = Backend Enforced (with any bypass noted)

### 3.1 Role Default Scopes by Domain (Workspace Roles)

| Permission Group / Key | `OWNER` | `ADMIN` | `DEPT_HEAD` | `MANAGER` | `PROJ_MGR` | `HR_MGR` | `MEMBER` | `PROJ_COLLAB` | `VIEWER` | `GUEST` | Backend Enforcement Note |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Org Management** (`organization.update`, `workspaces.create`, `delete`) | `ALL` (Org) | `ALL` (minus delete) | `NO` (WS) | `ALL` (Org Member) / `NO` | `NO` | `NO` | `organization.read` | `NO` | `organization.read` | `NO` | `Org.VIEWER` & `Org.MEMBER` hold `ORGANIZATION_READ`, exposing `PRIVATE` org workspaces (`HIER-020`). |
| **Workspace Settings & Billing** (`workspace.delete`, `transfer`, `billing.manage`) | `ALL` | `NO` (`OWNER_ONLY`) | `NO` | `NO` | `NO` | `NO` | `NO` | `NO` | `NO` | `NO` | Org Owner wrongly gets `OWNER_ONLY_PERMISSIONS` on org workspaces via `ORG_INHERITED` (`HIER-008`). |
| **RBAC & Roles** (`permissions.manage`, `workspace.roles.*`) | `ALL` | `ALL` | `NO` (read: `OWN`/`NO`) | `NO` | `NO` | `NO` | `NO` | `NO` | `NO` | `NO` | `validateDelegationCeiling` strictly enforces actor cannot grant unheld perms. |
| **Members & Invites** (`workspace.members.read`, `invitation.create`, `employees.view`) | `ALL` | `ALL` | `DEPT` | `TEAM` | `members.read: TEAM` / `emp.view: OWN` | `ALL` | `TeamAccess`-gated (`DEPT` / `NO`) | `NO` | `TeamAccess`-gated | `NO` | `PeopleDirectoryService` ignores `EMPLOYEES_VIEW` scope (`HIER-021`); HR docs skip scope (`HIER-003`). |
| **Departments** (`departments.view`, `create`, `update`, `manage_members`, `manage_managers`) | `ALL` | `ALL` | `DEPT` (`view`/`members`) | `TEAM` (`view`) | `TEAM` (`view`) | `ALL` (`view`) | `TeamAccess`-gated | `NO` | `TeamAccess`-gated | `NO` | `DepartmentsService` never calls `getEffectiveScope` on `listDepartments`, `getDepartment`, `listMembers`, `getDepartmentTasks`, `getDepartmentReports`! |
| **Projects** (`project.read`, `create`, `update`, `delete`, `archive`) | `ALL` | `ALL` | `PROJ`/`DEPT` (`read`/`create`/`update`) | `PROJ`/`TEAM` | `PROJ` | `OWN`/`NO` | `PUBLIC` (unless `TeamAccess`=`ASSIGNED`) | `PROJ` (scoped) | `PUBLIC`/`PROJ` | `PROJ` (scoped) | `ProjectAccessService` blocks `ADMIN` on `PRIVATE` projects (good), but `evaluateBatchPermissions` misses `scopedProjectSet` (`HIER-014`). |
| **Tasks — List Query (`queryTasks`)** (`task.read`) | `ALL` | `ALL` | `DEPT` | `TEAM` (resolves to `DEPT`) | `PROJ` | `OWN` | `ASSGN` / `DEPT` | `PROJ` (scoped) | `ASSGN` / `DEPT` | `PROJ` (scoped) | **Enforced in `queryTasks()`** (`applyFacetFiltersSortCountsAndPaginate`). `TEAM` = `DEPT` (`HIER-009`). |
| **Tasks — Direct ID (`getTask`, `getTaskActivity`, `getTaskComments`, `Attachments`)** | `ALL` | `ALL` | **`ALL` BYPASS** | **`ALL` BYPASS** | `PROJ` | **`ALL` BYPASS** | **`ALL` BYPASS** | `PROJ` (scoped) | **`ALL` BYPASS** | `PROJ` (scoped) | **`HIER-001`**: Direct endpoints skip `getEffectiveScope(TASK_READ)`; `getTaskActivity` & `listReviewQueue` skip `projectAccess` too! |
| **Tasks — Create & Assign (`createTask`, `assignUsers`, `createSubtask`)** | `ALL` | `ALL` | `DEPT` | `TEAM` | `PROJ` | `OWN` | `create: OWN/DEPT`, `assign: NO` | `create: NO` | `NO` | `NO` | **`HIER-010`**: `createTask` and `createSubtask` only check `TASK_CREATE` — omitting `TASK_ASSIGN` & `projectAccess` (in `createSubtask`). |
| **Approvals** (`approval.read`, `view_all`, `view_department`, `submit`, `decide`, `override`, `manage`) | `ALL` | `ALL` | `view_dept`, `decide`, `submit` | `decide`, `submit`, `view_dept` | `decide`, `submit` | `decide`, `submit` | `read`, `submit`, `decide` (when seated) | `read`, `submit` | `NO` | `NO` | `ApproverResolverService` + `ApprovalQueryService` enforce seat eligibility, `independent` anti-self-approval, & `ledDepartments` accurately. |
| **HR — Attendance & Leave** (`attendance.view`, `approve`, `leave.view`, `approve`) | `ALL` | `ALL` | `DEPT` | `TEAM` (1-hop only!) | `OWN` | `ALL` | `OWN` | `NO` | `OWN`/`NO` | `NO` | **`HIER-003`**: `AttendanceService.approveAttendance` skips `visibleUserIds` check! `listAttendance` & `LeaveService` enforce 1-hop (`HIER-005`). |
| **Ideas** (`idea.read`, `create`, `review`, `promote`, `manage`) | `ALL` | `ALL` | `idea.*` (dept scoped on review) | `idea.*` | `idea.*` | `idea.*` | `read`, `create`, `collaborate` | `NO` | `read` | `NO` | **`idea-visibility.ts` & `idea-rules.ts` consistently enforce `PRIVATE`, `DEPARTMENTS`, & anti-self-review.** |
| **Workload** (`workload.read`) | `ALL` | `ALL` | `DEPT` | `TEAM` (mixed w/ Dept) | `PROJ` | `TEAM` / `ALL` | `TeamAccess`-gated | `NO` | `NO` | `NO` | `WorkloadService.workloadLimit` combines `managedTeamScope` + `managedDepartmentIds` (`HIER-009`). |
| **Activity Feed** (`activity.view`) | `ALL` | `ALL` | **`ALL` BYPASS** | **`ALL` BYPASS** | **`ALL` BYPASS** | **`ALL` BYPASS** | **`ALL` BYPASS** | **`NO`/`BYPASS`** | **`ALL` BYPASS** | `NO` | **`HIER-002`**: `ActivityFeedService.getWorkspaceActivity` leaks ALL task & `PRIVATE` project activity workspace-wide! |
| **Reports (`ReportScopeService`)** (`reports.view`, `reports.view_own`, `reports.create`) | `ALL` | `ALL` | `DEPT` (CTE + 1-hop) | `TEAM` (Dept + 1-hop) | `PROJ` | `OWN`/`HR` | `OWN` / `ASSIGNED` | `PROJ` (scoped) | `OWN` | `PROJ` (scoped) | SQL `taskPredicate` cleanly hides `PRIVATE` projects & private tasks; mixes `TEAM` & `DEPT` and stops at 1-hop subordinates (`HIER-005`, `HIER-009`). |
| **Analytics & Operational Insights** (`analytics.read`) | `ALL` | `ALL` | **`PRIVATE` LEAK** | **`PRIVATE` LEAK** | `PROJ` (partial) | **`PRIVATE` LEAK** | **`PROJ` LEAK** | `PROJ` | `PROJ` | `NO` | **`HIER-016`**: `getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview` leak `PRIVATE` project tasks/approvals! |

*(Note: Full 230-key catalog verification confirmed via `mobile-frontend/scripts/sync-permissions.js --check`: `OK: 230 permission keys match the backend registry.`)*

---

## 4. Permission Inheritance, Overrides & Privilege Escalation Analysis

### 4.1 Precedence Rules (Actual Code)
In `AuthorizationService`:
1. **Workspace Owner** (`workspace.ownerId === actorId`): Bypass granting `ALL` permissions (except archived workspace limits and feature entitlements).
2. **Organization Owner (`org.ownerId === actorId`)**: **Bypass (`HIER-008`)** — `can()` (line 567) returns `true` for ANY permission including `OWNER_ONLY_PERMISSIONS`, and `computePermissionMatrix()` (line 903) returns all 230 permissions with `PermissionScope.ALL`.
3. **Explicit User Overrides (`UserPermissionOverride`)**: Applied after role grants (`granted: false` **DENY always beats ALLOW**). Verified by passing unit test (`authorization.service.spec.ts` / `multi-workspace-rbac-hr.spec.ts`).
4. **Team Access Policy (`TeamAccessService` / `team-access.constant.ts`)**: Can restrict sections (`PEOPLE`, `DEPARTMENTS`, `WORKLOAD`, `ACTIVITY`, `PROJECTS`) to `NO_ACCESS` / `ASSIGNED` for `team` (`MEMBER`, `VIEWER`) and `leads` (`MANAGER`, `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER`) tiers, UNLESS overridden by `UserPermissionOverride` or held via `ORG_INHERITED` full-access role (`isFullAccessRole`).
5. **Custom Roles & Delegation Ceiling (`validateDelegationCeiling`)**: `RolesService` enforces that a role creator/editor cannot include any `PermissionKey` they do not personally hold, nor exceed their own `PermissionScope` rank, nor assign `OWNER` or `OWNER_ONLY_PERMISSIONS`. Invite creation (`InvitationsService`) and role assignment (`WorkspacesService.updateMemberRole`) both enforce delegation ceiling. **Privilege escalation through role creation/assignment is effectively blocked.**

### 4.2 High-Severity RBAC Gaps
- **`HIER-008`**: `ORG_INHERITED` permission check in `AuthorizationService.can()` (lines 571–577) returns boolean `true` as soon as `rp.permission.key === permission && rp.granted !== false` — **completely discarding `rp.scope`**, ignoring `OWNER_ONLY_PERMISSIONS` for `org.ownerId`, and contrasting with `UserContextService` & `ProjectAccessService` which require explicit `WorkspaceMembership`.
- **`HIER-025`**: `SystemRoleKey` includes 10 workspace roles (missing `TEAM_LEADER`) and seeds only 7 org roles (missing `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER`).
- **Hardcoded Role Checks in Backend & UI**:
  - `WorkspacesService` / `InvitationsService` / `RolesService`: Protect `'OWNER'` / `OWNER_ONLY_PERMISSIONS` (intentional governance).
  - `ProjectAccessService:322,340` & `IdeaVisibility:66`: Hardcode `roleKey === 'ADMIN'` / `memberType === 'ADMIN'` (meanwhile `NotificationRecipientService:345` checks `mem?.memberType === 'ADMIN'` instead of `role.key`, failing for custom-promoted admins and exposing `PRIVATE` projects to `ADMIN`!).
  - `Web Frontend` (`MemberDetailDrawer`, `InviteMemberModal`, `CreateAccountForm`, `RolesPermissionsPanel`, `TeamAccessPanel`) and `Mobile Frontend` (`PersonAdminPanel`, `AddPeopleScreen`, `InviteCreateScreen`, `PeopleTab`) filter out `'OWNER'`, `'GUEST'`, `'PROJECT_COLLABORATOR'`, `'EXTERNAL_CLIENT'` by hardcoded key string instead of server capability flags.
