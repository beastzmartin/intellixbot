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
