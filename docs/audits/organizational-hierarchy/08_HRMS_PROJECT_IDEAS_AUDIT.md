# 08 — HRMS, Projects, Ideas & Clients Module Audit

## 1. HRMS (`Employees`, `Attendance`, `Leave`, `Org Chart / Hierarchy`)

### 1.1 Scope & Hierarchy Gaps (`HIER-003`, `HIER-005`, `HIER-011`, `HIER-018`)

| Operation / Endpoint | Location | Permission Checked | Scope / Visibility Enforced | Verdict & Finding |
|---|---|---|---|---|
| **List Employees (`listEmployees`)** | `employees.service.ts` | `EMPLOYEES_VIEW` | Calls `getVisibleUserIdsForScope()` (`OWN`, `TEAM` = 1-hop reports, `DEPARTMENT` = managed depts, `ALL`) | **PARTIAL (`HIER-005`: 1-hop only, skips secondary manager/team lead)** |
| **List Employee Documents (`listEmployeeDocuments`)** | `employees.service.ts:319-378` | `EMPLOYEES_VIEW` | **NONE!** Skips `getVisibleUserIdsForScope()`! | **FAIL (`HIER-003` — CRITICAL)** |
| **Download Employee Document (`downloadEmployeeDocument`)** | `employees.service.ts:379-422` | `EMPLOYEES_VIEW` | **NONE!** Skips `getVisibleUserIdsForScope()`! | **FAIL (`HIER-003` — CRITICAL)** |
| **Create/Link Employee (`createOrLinkEmployee`)** | `employees.service.ts:165` | `EMPLOYEES_CREATE` / `MANAGE` | Does NOT call `assertNoReportingCycle()` (`HIER-011`)! | **FAIL (`HIER-011`)** |
| **Update Employee (`updateEmployee`)** | `employees.service.ts:257` | `EMPLOYEES_UPDATE` / `MANAGE` | Calls cycle check, does **NOT verify `reportingManagerId` belongs to active member of `workspaceId`** (`HIER-018`) or invalidate `authz` cache (`HIER-012`)! | **FAIL (`HIER-018`, `HIER-012`)** |
| **List Attendance (`listAttendance`)** | `attendance.service.ts` | `ATTENDANCE_VIEW` | Calls `getVisibleUserIdsForScope()` (1-hop `reportingManagerId` / managed depts) | **PARTIAL (`HIER-005`)** |
| **Approve / Reject Attendance (`approveAttendance`)** | `attendance.service.ts:391-413` | `ATTENDANCE_APPROVE` | **NONE!** Does NOT verify target employee is in `visibleUserIds` (`getVisibleUserIdsForScope`)! | **FAIL (`HIER-003` — CRITICAL)** |
| **Leave Requests (`listLeaveRequests`, `approveLeave`, `rejectLeave`)** | `leave.service.ts` | `LEAVE_VIEW` / `LEAVE_APPROVE` / `LEAVE_REJECT` | Uses `getVisibleUserIdsForScope()`, blocks self-approval | **PARTIAL (`HIER-005` 1-hop only)** |
| **Hierarchy Person (`getPerson`)** | `hierarchy.service.ts:133-177` | `EMPLOYEES_VIEW` + `WORKSPACE_READ` | **NONE!** Never calls `getVisibleUserIdsForScope()` (`EMPLOYEES_VIEW` scope ignored)! Chain walk stops at `< 10`. | **FAIL (`HIER-003`, `HIER-019`)** |
| **Hierarchy Save (`savePerson`, `saveDepartment`)** | `hierarchy.service.ts:178-281` | `ORG_HIERARCHY_MANAGE` | Cycle check runs ONLY on `reportingManagerId` (skips `secondaryManagerId` & `teamLeadId`); never invalidates `authz` cache! | **FAIL (`HIER-011`, `HIER-012`)** |

---

## 2. Projects (`ProjectAccessService`, `ProjectsService`, `ProjectCollaborationService`)

### 2.1 Architecture & Strengths
`ProjectAccessService` (`project-access.service.ts`) provides strong structural isolation:
- Supports `PUBLIC`, `RESTRICTED` (department-inherited + `ProjectAccessRole` + explicit members), and `PRIVATE` (explicit project members / owner / creator + `ADMIN` exclusion!).
- `syncProjectsForDepartment` / `recalculateProjectDepartmentMembers` (`520-680`) cleanly sync `ProjectMember` rows on department updates while preserving `directRole` (`max(directRole, inheritedRole)`) and recording `ProjectMemberHistory`.
- `withoutPrivateDetails` (`152-164`) masks colleague emails, phones, and HR employee numbers when the caller lacks `EMPLOYEES_VIEW`.
- `getEligibleAssignees` / `validateAssigneesForProject` (`708-1049`) enforce 4 policies: `ANY_WORKSPACE_MEMBER`, `PROJECT_MEMBERS_ONLY`, `SELECTED_DEPARTMENTS_ONLY`, `SELECTED_EMPLOYEES_ONLY`, excluding `CLIENT_EXTERNAL` and suspended/removed members.

### 2.2 Project Discrepancies (`HIER-008`, `HIER-014`, `HIER-017`)
1. **`PRIVATE` Creator List-vs-Detail Discrepancy (`HIER-014`)**:
   - `evaluateProjectAccess` (`project-access.service.ts:348-350`) grants `projectRole = 'MANAGER'` to `project.createdBy === userId` on a `PRIVATE` project even when `!explicitMembership`.
   - `getAccessibleProjectIds` (`project-access.service.ts:482-500`) checks `{ ownerId: userId }` and `{ members: { some: { userId } } }`, **omitting `{ createdBy: userId }`**, so a `PRIVATE` project created for another owner vanishes from its creator's `/projects` list!
2. **`evaluateBatchPermissions` Guest Restriction Bug (`HIER-014`)**:
   - Line `1111` computes `scopedProjectSet = new Set(this.scopedProjects(workspaceMember))`, yet lines `1125-1127` assign `projectRole = 'VIEWER'` to EVERY `restrictedMember` project without checking `scopedProjectSet.has(project.id)`!
3. **Org Owner / Admin Without `WorkspaceMembership` (`HIER-008`)**:
   - `evaluateProjectAccess:282` and `getAccessibleProjectIds:468` rely on `workspace?.ownerId` and `workspace.members?.[0]`. An Org Owner/Admin who lacks a `WorkspaceMembership` gets `workspaceMember === undefined`, failing `RESTRICTED`/`PRIVATE` checks while passing `PUBLIC` checks via `can(PROJECT_UPDATE)`.
4. **Partial Workspace RBAC Intersection on Custom Member Overrides (`HIER-017`)**:
   - `ProjectCollaborationService.updateMemberPermissions` (`651-677`) lets any `manage_members` project manager set arbitrary boolean flags in `ProjectMember.customPermissions`.
   - `ProjectAccessService.evaluateProjectAccess` (`386-399`) only intersects `edit_project`, `delete_project`, `archive_project`, and `view_reports` with workspace RBAC — allowing custom overrides to grant `assign_tasks`, `manage_members`, `manage_settings`, `manage_milestones`, `manage_groups`, or `manage_files` even if stripped at the workspace RBAC level.

---

## 3. Ideas & Client Portal Assessment (Strongest Isolation Surfaces)

### 3.1 Ideas (`idea-visibility.ts`, `idea-rules.ts`, `IdeaReviewService`, `IdeaConversionService`)
- **Single Visibility Source of Truth**: `ideaVisibilityWhere` and `canViewIdea` (`idea-visibility.ts:88-117`) are applied uniformly across board, list, detail, search (`ProductivityViewsService.searchWorkspace:542`), dashboards, and notifications (`NotificationRecipientService:334-341`).
- **`PRIVATE` Strictness**: `PRIVATE` ideas are readable/editable **strictly** by `authorId`—Workspace Admins and Owners cannot view them (`canViewIdea:111-113`), nor can they be submitted for review without sharing first (`SHARE_BEFORE_REVIEW`).
- **Anti-Self-Review**: `canReviewIdea` (`idea-rules.ts:36`) blocks authors from reviewing their own ideas (`idea.authorId === actor.userId` allowed only for Workspace `isOwner`), and enforces department leadership (`managedDepartmentIds`) for department-scoped ideas.

### 3.2 Clients & Client Portal (`ClientPortalService`, `ProjectClientsService`)
- `assertClientProjectAccess` (`client-portal.service.ts:73-155`) strictly enforces:
  - Active `ProjectClient` row for `(userId, projectId)`
  - Active `Client` (`status === 'ACTIVE'`)
  - Project non-deleted, non-archived, `clientPortalEnabled === true`
  - Workspace sign-in policy satisfied + client permission map checked
- Portal task requests, comments (`CLIENT_VISIBLE` / `SELECTED_CLIENTS`), files, and client deliverable approvals (`decideApproval`) strictly match `projectId` & `client.id`.
- **Minor Finding**: In `NotificationRecipientService:360-379`, empty `scopedProjectIds: "[]"` fails to restrict guests/collaborators due to `allowedP.length > 0` guard (`HIER-022`).
