# 04 — Task Creation, Assignment, Visibility & Lifecycle Audit

## 1. Mermaid Diagram #5 — Task Creation, Assignment & Read Enforcement Paths

```mermaid
flowchart TD
    subgraph Create["Task & Subtask Creation Paths"]
        UI["Web / Mobile UI / Unified Modal"] --> Unified["TaskUnifiedService.createUnifiedTasks()"]
        AI["AiTaskCreatorService (Text + Voice)"] --> Unified
        MCP["McpServerService (create_task)"] --> Unified
        Unified --> TCreate["TasksService.createTask()"]
        TCreate --> C1["Asserts TASK_CREATE"]
        TCreate --> C2{"projectId?"}
        C2 -- Yes --> C3["projectAccess.assertProjectAction('create_edit_tasks') + validateAssigneesForProject()"]
        C2 -- No --> C4["SKIPS TASK_ASSIGN & Reporting Hierarchy! [HIER-010]"]
        DirectSub["TasksService.createSubtask()"] --> S1["Asserts TASK_CREATE ONLY (Skips projectAccess, validateActiveInternalAssignees & workload in Prisma path!) [HIER-010]"]
        Auto["AutomationsService (ASSIGN_USER)"] --> AutoWrite["Direct prisma.taskAssignment.upsert (Skips validateActiveInternalAssignees & project policy!) [HIER-015]"]
    end

    subgraph Read["Task Read Paths (Critical Split)"]
        ListQ["queryTasks() -> applyFacetFiltersSortCountsAndPaginate()"] --> StrictScope["Enforces accessibleProjectSet + readScope (OWN / ASSIGNED / DEPT=TEAM)"]
        DirectRead["getTask(), getTaskComments(), getTaskAttachments()"] --> Bypass1["Checks TASK_READ + projectAccess ONLY (NO readScope!) [HIER-001]"]
        ActivityRead["getTaskActivity() & ChecklistsService.listReviewQueue()"] --> Bypass2["Checks TASK_READ ONLY (NO projectAccess, NO readScope!) [HIER-001]"]
    end
```

---

## 2. Task Creation & Assignment Matrix

| Creation / Assignment Channel | Permission Checked | Project Policy Checked (`taskAssignmentPolicy`) | Active Internal User Check (`validateActiveInternalAssignees`) | Reporting Hierarchy Check | Verdict |
|---|---|---|---|---|---|
| `TasksService.createTask` (`assigneeIds[]`) | `TASK_CREATE` only (NO `TASK_ASSIGN`!) | Yes (`assertProjectAction('create_edit_tasks')` + `validateAssigneesForProject`) | Yes (`validateActiveInternalAssignees`) | None | **PARTIAL (`HIER-010`)** |
| `TaskUnifiedService.createUnifiedTasks` (Individual/Collab) | `TASK_CREATE` -> delegates to `createTask`/`createProjectTask` | Yes | Yes | None | **PARTIAL (`HIER-010`)** |
| `TasksService.createSubtask` (Prisma path) | `TASK_CREATE` only | **NO** (`parent.projectId` not checked!) | **NO** | None | **FAIL (`HIER-010`)** |
| `TasksService.assignUsers` | `TASK_ASSIGN` | Yes (`assign_tasks` + `validateAssigneesForProject`) | Yes | None | **PASS (policy)** / **NO HIERARCHY (`HIER-010`)** |
| `AiTaskCreatorService` (AI Text & Voice) | `TASK_CREATE` + `ai.use` -> delegates to `createUnifiedTasks` | Yes (via `createUnifiedTasks`) | Yes | None | **MATCHES UI** |
| `McpServerService` (`create_task`) | MCP Bearer + delegates to `createUnifiedTasks` | Yes (via `createUnifiedTasks`) | Yes | None | **MATCHES UI** |
| `AutomationsService` (`ASSIGN_USER` / `ROUND_ROBIN`) | Rule created-by never re-checked at runtime | **NO** | **NO** (`ROUND_ROBIN` counts across ALL workspaces!) | None | **FAIL (`HIER-015`)** |
| `WhatsApp Inbound Task Creation` | N/A | N/A | N/A | N/A | **NOT IMPLEMENTED (`HIER-023`)** |

---

## 3. Task Visibility Audit Across All Views

| View / Endpoint | Location | Enforces `PermissionScope` (`OWN`/`ASSIGNED`/`TEAM`/`DEPARTMENT`)? | Enforces `ProjectAccessService` (`PRIVATE`/`RESTRICTED`/Guest)? | Consistency Issues |
|---|---|---|---|---|
| **Task Hub List (`queryTasks`)** | `tasks.service.ts:6707` & `6299-6351` | Yes (`NO_ACCESS`, `OWN`, `ASSIGNED`, `SELECTED_PROJECTS`, `DEPARTMENT`/`TEAM`) | Yes (`getAccessibleProjectIds`) | `TEAM` resolves identically to `DEPARTMENT` (`myDeptSet`), ignoring reporting hierarchy (`HIER-009`). |
| **My Tasks (`ProductivityViewsService.getMyTasks`)** | `productivity-views.service.ts:46` | Personal (`assignments` / `ownerId` / `watchers`) | Yes (`getAccessibleProjectIds`) | Consistent. |
| **Trash & Archive (`listRemovedTasks`)** | `tasks.service.ts:6062-6093` | Partial (`scope !== ALL` -> `assignments/ownerId/createdBy`, omits `DEPARTMENT`/`TEAM` dept tasks) | Yes (`getAccessibleProjectIds`) | Department heads lose visibility of archived department tasks unless assigned/creator. |
| **Single Task (`getTask`)** | `tasks.service.ts:1833-2013` | **NO** (`assertPermission(TASK_READ)` only!) | Yes (if `task.projectId`) | **`HIER-001`**: Any user with `TASK_READ` (`OWN` or `ASSIGNED`) can fetch ANY non-project or `PUBLIC`-project task by UUID. |
| **Task Comments (`getTaskComments`)** | `tasks.service.ts:7131-7154` | **NO** | Yes (if `task.projectId`) | **`HIER-001`**: Same horizontal leak for `OWN`/`ASSIGNED` users. |
| **Task Attachments (`getTaskAttachments`, `Download`)** | `tasks.service.ts:7429-7451`, `7720-7755` | **NO** | Yes (Prisma path; **NO** in DevFallback!) | **`HIER-001`**: Attachment titles/downloads exposed for non-project / `PUBLIC` project tasks. |
| **Task Activity (`getTaskActivity`)** | `tasks.service.ts:6098-6128` | **NO** | **NO** (`projectId` not even selected!) | **`HIER-001`**: Exposes titles & change history of tasks inside **`PRIVATE` projects**! |
| **Checklists Queue (`listReviewQueue`)** | `checklists.service.ts:2378-2485` | **NO** | **NO** | **`HIER-001`**: Exposes checklist items, task keys/titles, & projects across **`PRIVATE` projects**! |
| **Bulk Operations (`bulkOperations`)** | `tasks.service.ts:6914-7126` | **NO** | Yes (`create_edit_tasks`) | **`HIER-001`**, **`HIER-026`**: `removeAssignee` called twice (7057-7058); `OWN`/`ASSIGNED` users can bulk-modify any non-project task; skips `TASK_DELETE`/`TASK_CREATE` checks before routing. |

---

## 4. Detailed Findings

### `HIER-001` — Direct-ID Task Reads, Sub-Resources & Checklist Queue Bypass Scope & Project Visibility
- **Severity**: **CRITICAL**
- **Affected Components**: `TasksService` (`getTask`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `getTaskAttachmentForDownload`, `bulkOperations`), `ChecklistsService.listReviewQueue`
- **Root Cause**:
  1. `queryTasks()` (`tasks.service.ts:6316-6351`) enforces `readScope` (`OWN`, `ASSIGNED`, `SELECTED_PROJECTS`, `DEPARTMENT`, `TEAM`), whereas `getTask:2007`, `getTaskComments:7148`, `getTaskAttachments:7446`, `getTaskAttachmentForDownload:7750`, and `bulkOperations:7004` only invoke `authz.assertPermission(userId, ..., { workspaceId })`, omitting `getEffectiveScope()` checks entirely.
  2. `TasksService.getTaskActivity:6108-6119` fails even to `select: { projectId: true }` or call `projectAccess.assertProjectAction(userId, task.projectId, 'view')`.
  3. `ChecklistsService.listReviewQueue:2389` asserts `TASK_READ` only, returning checklist submissions across `PRIVATE` and `RESTRICTED` projects without `getAccessibleProjectIds()` or `readScope`.
- **Reproduction Steps**:
  1. Assign User B role `MEMBER` with `TASK_READ` scope `OWN` (or `GUEST` in Project 1).
  2. Create Task X inside a `PRIVATE` Project 2 (or non-project task owned by User A).
  3. User B calls `GET /api/v1/tasks/:taskXId/activity` or `GET /api/v1/checklists/review-queue?workspaceId=...`.
  4. **Actual**: HTTP `200 OK` returns full activity entries, task key, and checklist proofs. User B can also call `GET /api/v1/tasks/:nonProjectTaskId` to read User A's personal non-project task.
- **Remediation**: Implement a single shared `TasksService.assertCanAccessTask(userId, task, action: 'read' | 'update' | 'delete' | 'assign')` helper verifying BOTH `ProjectAccessService` AND `AuthorizationService.getEffectiveScope()` (using unified hierarchy/department sets + parent-task propagation for subtasks), and invoke it in `getTask`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `getTaskAttachmentForDownload`, `updateTask`, `completeTask`, `reopenTask`, `createSubtask`, `reparentTask`, `bulkOperations`, and `ChecklistsService.listReviewQueue`.

---

### `HIER-010` — Task & Subtask Creation Bypass `TASK_ASSIGN`, Project Isolation, & Assignee Validation
- **Severity**: **HIGH**
- **Affected Components**: `TasksService.createTask`, `TasksService.createSubtask`, `TaskUnifiedService.createUnifiedTasks`
- **Root Cause**:
  - `tasks.service.ts:651`: `createTask` asserts `TASK_CREATE`, checks `projectAccess.assertProjectAction('create_edit_tasks')`, and validates `dto.assigneeIds` via `validateActiveInternalAssignees`, but **never verifies `PermissionKey.TASK_ASSIGN`** (or `projectAccess.assertProjectAction('assign_tasks')`) when `dto.assigneeIds` includes users other than `userId`.
  - `tasks.service.ts:4164-4230`: `createSubtask` asserts `TASK_CREATE` only on `parent.workspaceId` and skips `projectAccess.assertProjectAction(parent.projectId, 'create_edit_tasks')`, skips `validateActiveInternalAssignees`, skips `validateAssigneesForProject`, and skips `assertWorkloadAllowedForAssignees`.
- **Security Impact**:
  1. Any Employee lacking `TASK_ASSIGN` (who holds `TASK_CREATE`) can assign non-project tasks to any executive/colleague on creation.
  2. Any member with `TASK_CREATE` who knows a `parentTaskId` inside a `PRIVATE` project can create a subtask inside that `PRIVATE` project and assign external/suspended users to it.
- **Remediation**:
  - In `createTask` / `createUnifiedTasks`: when `assigneeIds` contains any user other than `userId` (self-assignment), assert `TASK_ASSIGN` + `projectAccess('assign_tasks')` (and verify target is within authorized scope for `TEAM`/`DEPARTMENT`-scoped `TASK_ASSIGN`).
  - In `createSubtask`: reuse `projectAccess.assertProjectAction('create_edit_tasks')`, `validateActiveInternalAssignees`, `validateAssigneesForProject`, and `assertWorkloadAllowedForAssignees`, and verify parent task visibility (`assertCanAccessTask`).

---

### `HIER-028` — `DevFallbackStore` Branches Diverge From Prisma Authorization Checks
- **Severity**: **LOW**
- **Affected Components**: `TasksService`, `ProjectsService`, `ChecklistsService`, `ActivityFeedService`
- **Root Cause**: Services maintain separate `if (this.devStore?.isDevModeActive())` blocks that duplicate partial validation logic (e.g., `TasksService.getTaskActivity:6100` & `getTaskComments:7133` & `getTaskAttachments:7431` skip `projectAccess.assertProjectAction` in dev-store branches; `ProjectsService.listProjects:615` falls back to returning ALL workspace projects if `prisma.workspace.findUnique` is missing on minimal mocks).
- **Remediation**: Centralize authorization evaluation prior to Prisma vs `DevFallbackStore` persistence routing so security checks cannot drift between execution backends.
