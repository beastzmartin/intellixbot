# 15 — 8-Phase Implementation & Remediation Roadmap

> **Note**: This roadmap executes **after** the current audit reporting phase is reviewed and approved. Each phase includes clear acceptance criteria, regression tests, and rollback strategies.

---

## Phase Overview & Sequence

| Phase | Name | Findings Addressed | Priority | Risk Level |
|---|---|---|---|---|
| **Phase 0** | Immediate Security Hotfixes (Unprotected Endpoints, Docs, Files, Activity) | `HIER-001`, `HIER-002`, `HIER-003`, `HIER-004`, `HIER-016` | **P0 — Immediate** | Low (Additive guards) |
| **Phase 1** | Notification EventKey Normalization & Outbox Reliability | `HIER-006`, `HIER-022`, `HIER-027` | **P0 — Immediate** | Low |
| **Phase 2** | RBAC Org-Inheritance Alignment & Cache Invalidation | `HIER-008`, `HIER-012`, `HIER-020`, `HIER-021`, `HIER-025` | **P1 — High** | Medium |
| **Phase 3** | Transitive Reporting Graph & Multi-Edge Cycle Enforcement | `HIER-005`, `HIER-011`, `HIER-018`, `HIER-019`, `HIER-026` | **P1 — High** | Medium |
| **Phase 4** | Unified `TaskAccessService` & Subtask/Assignment/Project Alignment | `HIER-010`, `HIER-014`, `HIER-017`, `HIER-028` | **P1 — High** | Medium |
| **Phase 5** | Team Model Re-Architecture & `TEAM` vs `DEPARTMENT` Scope Split | `HIER-009` | **P2 — Medium** | High (Schema + migration) |
| **Phase 6** | Cascading Offboarding, Real-Time Room Isolation & Automation Hardening | `HIER-007`, `HIER-013`, `HIER-015`, `HIER-029` | **P2 — Medium** | Medium |
| **Phase 7** | Cross-Platform Web/Mobile Parity, Type Hygiene & Live PostgreSQL E2E Gate | `HIER-023`, `HIER-024`, `HIER-030` | **P3 — Normal** | Low |

---

## Phase-by-Phase Execution Plan

### Phase 0 — Immediate Security Hotfixes (P0)
- **Changes**:
  1. Secure `WorkspacesController.getModuleDisableImpact` with `@CurrentUser('id')` and `authz.assertPermission(userId, PermissionKey.SETTINGS_READ, { workspaceId })`.
  2. Harden `FilesController.assertCanReadAsset` to reject direct download of `TASK_ATTACHMENT`, `EMPLOYEE_DOCUMENT`, and `PROJECT_FILE` (forcing resource-authorized endpoints) or delegate to their respective service permission checks.
  3. Enforce `getVisibleUserIdsForScope()` inside `EmployeesService.listEmployeeDocuments`, `downloadEmployeeDocument`, `AttendanceService.approveAttendance`, and `HierarchyService.getPerson`.
  4. Filter `ActivityFeedService.getWorkspaceActivity`, `getActivityDetails`, `exportActivity`, `ChecklistsService.listReviewQueue`, and `AnalyticsService` (`getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview`) via `ProjectAccessService.getAccessibleProjectIds()` and `TASK_READ` effective scope.
- **Verification**: Add security regression tests covering `OWN`/`ASSIGNED`/`TEAM` horizontal isolation and `PRIVATE` project boundary across all 6 endpoints.
- **Rollback**: Independent guard functions reversible per controller/service.

### Phase 1 — Notification EventKey Alignment & Outbox Durability (P0)
- **Changes**:
  1. Fix all 13+ mismatched keys in `NotificationEngineService.registerOutboxSubscriptions` (`directMap` & inline handlers), `NotificationEngineService` deadline sweep, `ChecklistsService:1864`, and `WorkspacesService:958` to emit canonical `CORE_NOTIFICATION_EVENTS` keys (`task.status.changed`, `task.comment.added`, `task.user.mentioned`, `task.priority.changed`, `task.due_date.changed`, `task.checklist.completed`, `project.member.added`, `project.status.changed`, `project.deadline.approaching`, `milestone.completed`, `milestone.overdue`, `department.member.added`, `workspace.ownership.transferred`), and register missing descriptors (`client.invitation.accepted`, `task.client.request`, `automation.failed`).
  2. Add missing emitters for `employee.department.changed`, `employee.role.changed`, `department.manager.changed`, `task.reassigned`.
  3. Fix `NotificationRecipientService` (`PRIVATE` projects require explicit membership regardless of `ADMIN` `memberType`; check `role.key` for `WORKSPACE_ADMINS`; enforce `allowedP.length === 0` denial for empty-scoped Guests).
  4. Ensure `OutboxService.recordEvent` does not mark rows `PUBLISHED` until handlers succeed or processes asynchronously via pending outbox sweep.
- **Verification**: Automated registry-completeness test asserting 100% of emitted `eventKey` strings resolve in `NotificationRegistryService.getDescriptor()`.

### Phase 2 — RBAC Org-Inheritance & Cache Synchronization (P1)
- **Changes**:
  1. Refactor `AuthorizationService.can()` & `computePermissionMatrix()` so `ORG_INHERITED` evaluates `rp.scope` strictly, excludes `OWNER_ONLY_PERMISSIONS` unless `workspace.ownerId === actorId` (or explicit policy), and aligns `UserContextService` + `ProjectAccessService` + `custom-field-visibility.ts` on Org Admin/Owner visibility.
  2. Restrict `OrganizationsService.getOrganizationWorkspaces` from exposing `PRIVATE` org workspaces to users lacking `ORGANIZATION_UPDATE` or explicit workspace membership.
  3. Inject `AuthorizationService.invalidateAndNotify()` into all `DepartmentsService`, `HierarchyService`, and `OrganizationsService` membership/hierarchy mutations.
  4. Reconcile `PeopleDirectoryService` `EMPLOYEES_VIEW` vs `WORKSPACE_MEMBERS_READ` scope checks and fix `DashboardStatisticsService.getAuthorizedFilterOptions` empty-`managedTeamScope` fallback.

### Phase 3 — Transitive Reporting Graph & Multi-Edge Acyclicity (P1)
- **Changes**:
  1. Create shared `HierarchyGraphService` backed by PostgreSQL `WITH RECURSIVE` CTE returning direct + indirect subordinates (`Employee.reportingManagerId` + optional `TEAM_LEAD`), bounded safely against cycles.
  2. Replace 1-hop `reportingManagerId` lookups in `EmployeesService`, `ReportScopeService`, and `AuthorizationService` (`managedTeamScope`) with `HierarchyGraphService`.
  3. Implement multi-edge cycle checking across `reportingManagerId`, `secondaryManagerId`, and `teamLeadId` in `HierarchyService.savePerson`, `EmployeesService.createOrLinkEmployee`, `AccountProvisioningService`, and `InvitationsService`.
  4. Add `workspaceId` & `deletedAt: null` validation on `DepartmentsService.updateDepartment` `parentDepartmentId`, and make depth bounds configurable.

### Phase 4 — Unified `TaskAccessService` & Project Policy Parity (P1)
- **Changes**:
  1. Introduce `TaskAccessService.assertCanAccess(userId, task, action)` called by `TasksService` (`getTask`, `getTaskActivity`, `getTaskComments`, `getTaskAttachments`, `getTaskAttachmentForDownload`, `updateTask`, `createSubtask`, `bulkOperations`), `TaskCompletionEngineService.reviewCompletionProof`, and `McpServerService`.
  2. Enforce `PermissionKey.TASK_ASSIGN` + `projectAccess('assign_tasks')` in `createTask` / `createSubtask` whenever `assigneeIds` targets users other than self (`userId`), and remove duplicate `removeAssignee` on `tasks.service.ts:7058`.
  3. Align `ProjectAccessService`: add `{ createdBy: userId }` to `getAccessibleProjectIds`, fix `evaluateBatchPermissions` `scopedProjectSet` check for restricted members, and intersect all 12 project actions with workspace RBAC on custom member overrides.

### Phase 5 — `Team` Model Unification & Migration (P2)
- **Changes**:
  1. Add Prisma migration adding nullable `workspaceId`, `departmentId`, and `parentTeamId` to `Team` (with backfill script or migration guide for existing org teams), enforce `PRIVATE` team membership checks in `TeamsService`, and validate `TeamMember.role` enum.
  2. Cleanly separate `PermissionScope.TEAM` (reporting subtree + led `Team`s) from `PermissionScope.DEPARTMENT` (department subtree) across `TasksService`, `WorkloadService`, `EmployeesService`, and `ReportScopeService`.
- **Rollback**: Expand-and-contract migration keeps `organizationId` intact during transition.

### Phase 6 — Offboarding Cascade, Socket Isolation & Automation Safety (P2)
- **Changes**:
  1. Cascade `OrganizationsService.suspendMember`/`removeMember` to org `WorkspaceMembership`s; add offboarding cleanup in `WorkspacesService.removeMember` clearing dangling `reportingManagerId`, `EmployeeReportingRelationship`, `DepartmentRoleAssignment`, and `ProjectRoleAssignment` + immediate `ApprovalWorkerService` seat repair.
  2. Prefix Socket.IO rooms with `ws:{workspaceId}:...`, enforce `TaskAccessService` / `DEPARTMENT_VIEW` inside `SubscriptionService`, and evict rooms selectively on `project.member.removed` and role changes.
  3. Route `AutomationsService` `ASSIGN_USER` through `TasksService.validateActiveInternalAssignees` & `ProjectAccessService.validateAssigneesForProject`, fix `ROUND_ROBIN` query to current `workspaceId` + active open tasks, and emit `automation.failed` notifications.

### Phase 7 — Web/Mobile Parity, Type Hygiene & Full Live PostgreSQL E2E Verification (P3)
- **Changes**:
  1. Complete `web-frontend/src/lib/workspace/route-access.ts` coverage for `/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks`, `/attendance`, `/leave`, `/settings/notifications`, `/super-admin`.
  2. Resolve the 6 TypeScript errors in `mobile-frontend` test fixtures so `tsc --noEmit` passes clean; drive UI role filtering from API capability flags rather than hardcoded role keys.
  3. Provision PostgreSQL CI test container and execute all 27 backend E2E specs + 30-case hierarchy & RBAC E2E test suite as a required release gate.
