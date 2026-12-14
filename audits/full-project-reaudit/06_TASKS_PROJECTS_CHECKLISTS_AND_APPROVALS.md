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
