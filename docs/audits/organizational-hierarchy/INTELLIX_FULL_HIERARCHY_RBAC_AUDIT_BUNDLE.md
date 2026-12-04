# INTELLIX.BOT — COMPLETE ORGANIZATIONAL HIERARCHY, RBAC & SYSTEM INTEGRITY AUDIT (ALL-IN-ONE AI CONTEXT BUNDLE)

> **Generated**: 2026-12-04  
> **Contents**: Full verbatim consolidation of all 17 audit reports (`MASTER_HIERARCHY_AUDIT_REPORT.md`, `00_EXECUTIVE_SUMMARY.md` through `15_IMPLEMENTATION_ROADMAP.md`) for direct AI ingestion.

---

## Table of Contents (Included Files)

1. `MASTER_HIERARCHY_AUDIT_REPORT.md`
2. `00_EXECUTIVE_SUMMARY.md`
3. `01_CURRENT_ARCHITECTURE.md`
4. `02_HIERARCHY_AUDIT.md`
5. `03_RBAC_PERMISSION_MATRIX.md`
6. `04_TASK_ACCESS_AUDIT.md`
7. `05_NOTIFICATION_AUDIT.md`
8. `06_NOTIFICATION_RECIPIENT_MATRIX.md`
9. `07_APPROVAL_ESCALATION_AUDIT.md`
10. `08_HRMS_PROJECT_IDEAS_AUDIT.md`
11. `09_API_SECURITY_AUDIT.md`
12. `10_DATABASE_INTEGRITY_AUDIT.md`
13. `11_WEB_MOBILE_PARITY_AUDIT.md`
14. `12_REALTIME_AUTOMATION_AUDIT.md`
15. `13_TEST_RESULTS.md`
16. `14_RECOMMENDED_ARCHITECTURE.md`
17. `15_IMPLEMENTATION_ROADMAP.md`

---

<!-- ==================== BEGIN FILE: MASTER_HIERARCHY_AUDIT_REPORT.md ==================== -->

# MASTER ORGANIZATIONAL HIERARCHY, RBAC & SYSTEM INTEGRITY AUDIT REPORT — INTELLIX.BOT

> **Status**: Complete Audit Report (Read-Only Assessment)  
> **Scope**: `backend/`, `web-frontend/`, `mobile-frontend/`, `backend/prisma/schema.prisma`, 35 migrations, OpenAPI contract, real-time Socket.IO, notifications, approvals, HRMS, projects, ideas, AI/MCP, automations, analytics, and reports.  
> **Date**: December 4, 2026

---

## 1. Executive Synthesis & Navigation Index

This Master Report consolidates the findings of **16 specialized domain audit documents** stored in [`docs/audits/organizational-hierarchy/`](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/):

| Document | Scope Covered |
|---|---|
| [00_EXECUTIVE_SUMMARY.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/00_EXECUTIVE_SUMMARY.md) | Executive brief, Top 10 findings & quick wins, scorecard, 10 audit answers |
| [01_CURRENT_ARCHITECTURE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/01_CURRENT_ARCHITECTURE.md) | Module dependency map (Diagram #1), Tenant architecture (Diagram #2), DB/controller counts |
| [02_HIERARCHY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/02_HIERARCHY_AUDIT.md) | Reference vs current hierarchy (Diagram #3), transitive reporting, cycles, orphans |
| [03_RBAC_PERMISSION_MATRIX.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/03_RBAC_PERMISSION_MATRIX.md) | RBAC evaluation flow (Diagram #4), 230 permissions, all roles, full role-vs-module matrix |
| [04_TASK_ACCESS_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/04_TASK_ACCESS_AUDIT.md) | Task creation/read flows (Diagram #5), direct-ID bypasses, AI/Voice/MCP/Automation parity |
| [05_NOTIFICATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/05_NOTIFICATION_AUDIT.md) | Event routing & failure points (Diagram #6), registry key mismatches, privacy boundaries |
| [06_NOTIFICATION_RECIPIENT_MATRIX.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/06_NOTIFICATION_RECIPIENT_MATRIX.md) | Complete initiator/recipient/exclusion audit across all event domains |
| [07_APPROVAL_ESCALATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/07_APPROVAL_ESCALATION_AUDIT.md) | Approval Engine v2 & escalation flow (Diagram #7), self-approval, delegation, worker repair |
| [08_HRMS_PROJECT_IDEAS_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/08_HRMS_PROJECT_IDEAS_AUDIT.md) | HRMS docs/attendance/leave, Project visibility/overrides, Ideas, Client Portal |
| [09_API_SECURITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/09_API_SECURITY_AUDIT.md) | 62 controllers / 1,121 endpoints guard audit, unprotected & horizontal bypass inventory |
| [10_DATABASE_INTEGRITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/10_DATABASE_INTEGRITY_AUDIT.md) | 256 Prisma models, duplicated truth fields, cascade & constraint gaps |
| [11_WEB_MOBILE_PARITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/11_WEB_MOBILE_PARITY_AUDIT.md) | Cross-platform flow (Diagram #8), Web vs Mobile feature/gate/TS drift comparison |
| [12_REALTIME_AUTOMATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/12_REALTIME_AUTOMATION_AUDIT.md) | Socket.IO room auth/eviction, Outbox durability, Automations engine bypasses |
| [13_TEST_RESULTS.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/13_TEST_RESULTS.md) | Verified unit/integration/E2E/typecheck runs + 30-case evaluation table |
| [14_RECOMMENDED_ARCHITECTURE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/14_RECOMMENDED_ARCHITECTURE.md) | Proposed architecture (Diagrams #9, #10, #11, #12) & unified policy layer design |
| [15_IMPLEMENTATION_ROADMAP.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/15_IMPLEMENTATION_ROADMAP.md) | Sequenced 8-phase remediation plan (Phases 0–7) with acceptance criteria |

---

## 2. Complete Findings Register (`HIER-001` – `HIER-030`)

| ID | Severity | Title | Primary Location(s) |
|---|---|---|---|
| **HIER-001** | **CRITICAL** | Direct-ID Task Reads, Sub-Resources & Checklists Queue Bypass `PermissionScope` & Project Isolation | `tasks.service.ts:1833,6098,6914,7131,7429,7720`, `checklists.service.ts:2378` |
| **HIER-002** | **CRITICAL** | Activity Feed & Export Leak `PRIVATE`/`RESTRICTED` Project Activity Across Workspace | `activity-feed.service.ts:360-590,611,757` |
| **HIER-003** | **CRITICAL** | HR Documents, Attendance Approvals & Hierarchy Person Lookup Omit Reporting-Scope Filtering | `employees.service.ts:319-422`, `attendance.service.ts:391-413`, `hierarchy.service.ts:133` |
| **HIER-004** | **CRITICAL** | Unprotected `module-impact` Endpoint & Unrestricted Workspace Asset File Downloads | `workspaces.controller.ts:188-196`, `files.controller.ts:38-68,122-203` |
| **HIER-005** | **CRITICAL** | Transitive Subordinate Hierarchy Missing (1-Hop `reportingManagerId` Only Across HR, Reports & Authz) | `employees.service.ts:58-81`, `report-scope.service.ts:221-224`, `authorization.service.ts` |
| **HIER-006** | **CRITICAL** | 13+ Notification `eventKey` Dot-vs-Underscore Mismatches Drop Default Recipients & Rules | `notification-engine.service.ts:135,151,187-390`, `notification-registry.service.ts:42`, `checklists.service.ts:1864`, `workspaces.service.ts:958` |
| **HIER-007** | **CRITICAL** | Org/Workspace Removal Leaves Active `WorkspaceMembership`, Stale Subordinates & Role Assignments | `organizations.service.ts:462-542`, `workspaces.service.ts` |
| **HIER-008** | **HIGH** | `ORG_INHERITED` RBAC Bypasses `PermissionScope` & Grants `OWNER_ONLY_PERMISSIONS` vs Non-Member UI/Proj Desync | `authorization.service.ts:548-578,898-921`, `user-context.service.ts`, `project-access.service.ts:281`, `custom-field-visibility.ts:14` |
| **HIER-009** | **HIGH** | Orphaned Org-Only `Team` Entity vs Conflated `PermissionScope.TEAM` / `DEPARTMENT` Semantics | `schema.prisma` (`Team`), `teams.service.ts:69-108,279`, `tasks.service.ts:6340`, `workload.service.ts:47`, `report-scope.service.ts:362` |
| **HIER-010** | **HIGH** | Task & Subtask Creation Bypass `TASK_ASSIGN`, Project Policies & Active Internal Assignee Checks | `tasks.service.ts:651,4164-4230`, `task-completion-engine.service.ts:1452` |
| **HIER-011** | **HIGH** | Multi-Edge Reporting Cycle Checks Missing on Secondary Manager, Team Lead & Employee Creation | `hierarchy.service.ts:178-214`, `employees.service.ts:165`, `account-provisioning.service.ts`, `invitations.service.ts` |
| **HIER-012** | **HIGH** | `DepartmentsService` & `HierarchyService` Mutations Never Invalidate RBAC `secCtxCache` / `matrixCache` | `departments.service.ts`, `hierarchy.service.ts`, `authorization.service.ts` |
| **HIER-013** | **HIGH** | Real-Time `SubscriptionService` Skips Task/Dept Scopes & `RealtimeGateway` Over-Evicts Cross-WS Rooms | `subscription.service.ts:180-224`, `realtime.gateway.ts:321-372` |
| **HIER-014** | **HIGH** | `PRIVATE` Project Creator List Discrepancy, Guest Batch Bug & `NotificationRecipient` `ADMIN` Leak | `project-access.service.ts:348,482,1111-1127`, `notification-recipient.service.ts:345` |
| **HIER-015** | **HIGH** | Automations `ASSIGN_USER` Bypasses Assignee/Project Checks & `ROUND_ROBIN` Counts Across All Workspaces | `automations.service.ts:630-732` |
| **HIER-016** | **HIGH** | `AnalyticsService` (`Insights`, `Department`, `OrgOverview`) Leaks `PRIVATE` Project & Unscoped Tasks | `analytics.service.ts:211-398` |
| **HIER-017** | **HIGH** | Project `customPermissions` Overrides Bypass Workspace RBAC on 8 of 12 Project Actions | `project-collaboration.service.ts:651`, `project-access.service.ts:386-399` |
| **HIER-018** | **HIGH** | Employee `reportingManagerId` Update Lacks Active Same-Workspace Validation | `employees.service.ts:165,257` |
| **HIER-019** | **MEDIUM** | Hardcoded Dept/Hierarchy Depth Caps (`>5` / `<10`) & Missing Workspace Check on Dept Reparenting | `departments.service.ts:58,591-593`, `hierarchy.service.ts:150` |
| **HIER-020** | **MEDIUM** | `OrganizationsService.getOrganizationWorkspaces` Exposes `PRIVATE` Workspaces; Admin Creator Gets `OWNER` | `organizations.service.ts:559,585` |
| **HIER-021** | **MEDIUM** | `PeopleDirectoryService` Dual-Perm Single-Scope Split & Dashboard Member Dropdown Fallback Leak | `people-directory.service.ts:156-168`, `dashboard-statistics.service.ts:184-188` |
| **HIER-022** | **MEDIUM** | Missing Registry Emitters, Empty `scopedProjectIds: "[]"` Guest Bypass & Non-Retryable Non-Tx Outbox | `outbox.service.ts:76-100`, `notification-recipient.service.ts:360`, `notification-event-registry.ts` |
| **HIER-023** | **MEDIUM** | No Inbound WhatsApp Task Creation; Mobile Lacks Custom Roles, Billing, Client Portal & Approval Builder UI | `whatsapp-cloud.service.ts:440`, `mobile-frontend/src/features/` |
| **HIER-024** | **MEDIUM** | Web `route-access.ts` Missing Route Gates for Approvals, Ideas, Clients, Checklists, Tasks, HR | `web-frontend/src/lib/workspace/route-access.ts` |
| **HIER-025** | **MEDIUM** | No Dedicated `TEAM_LEADER` System Role; Org Seed Omits `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_MANAGER` | `permissions.constant.ts` |
| **HIER-026** | **MEDIUM** | Inconsistent Department Fallbacks Across Modules & Duplicate `removeAssignee` Call in Bulk Ops | `tasks.service.ts:7057-7058`, `approver-resolver.service.ts:108-111` |
| **HIER-027** | **LOW** | Notification Deep Links & Delivered Titles Persist After Access Revocation From `PRIVATE` Projects | `notification-event-registry.ts`, `notifications.service.ts` |
| **HIER-028** | **LOW** | `DevFallbackStore` Branches Diverge From Prisma Authorization Checks | `tasks.service.ts`, `projects.service.ts`, `checklists.service.ts` |
| **HIER-029** | **LOW** | Legacy Approvals v1 Runtime Adoption & Dual Path Maintenance | `approval-worker.service.ts:27-29`, `notification-recipient.service.ts:123` |
| **HIER-030** | **LOW** | `mobile-frontend` `tsc --noEmit` Fails With 6 TypeScript Errors Across 4 Test Files | `mobile-frontend/tests/unit/{part8/{ai,approvals,infrastructure}.test.ts,tasks/idempotency.test.ts}` |

---

## 3. Audit Sign-Off Constraints Verified

- **Zero Production Code Modified**: No files in `backend/src/`, `web-frontend/src/`, `mobile-frontend/src/`, or `backend/prisma/` were altered.
- **Zero Destructive Database Actions**: No database migrations, resets, drops, or test writes were run; PostgreSQL runtime integration/E2E checks are transparently marked `NOT VERIFIED`.
- **100% Evidence Grounded**: Every file path, line range, permission key, test suite count, and typecheck result cited across all 17 reports was directly observed in repository source files or tool outputs.

<!-- ==================== END FILE: MASTER_HIERARCHY_AUDIT_REPORT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 00_EXECUTIVE_SUMMARY.md ==================== -->

# 00 — Executive Summary: Intellix.bot Organizational Hierarchy, RBAC & System Integrity Audit

> **Audit Classification**: Principal Architecture, Multi-Tenant Security, Organizational Hierarchy, RBAC & Cross-Platform QA Audit  
> **Mode**: Read-Only Discovery & Evidence-Based Reporting (Zero production code modifications)  
> **Date**: December 4, 2026  
> **Auditor**: Principal Software Architect & Enterprise SaaS Security Auditor

---

## 1. Overall Assessment

Intellix.bot demonstrates **mature foundational engineering** in several critical subsystems—notably its **230-key RBAC permission catalog** (`PermissionScope` + explicit `DENY` overrides + delegation ceilings), **Approval Engine v2** (`ApproverResolverService` + `ApprovalWorkerService` automated seat repair & cycle-safe temporary delegations), **transactional security boundaries on Report Center (`ReportScopeService`)**, **Project Access Control (`ProjectAccessService`)**, and **Client Portal tenant separation (`ClientPortalService`)**.

However, the platform exhibits **structural fragmentation and enforcement inconsistency** across hierarchy resolution, secondary task/activity read paths, real-time subscriptions, and notification event routing. Most critically:

1. **The `Team` model is architecturally orphaned**: `Team` and `TeamMember` exist solely under `Organization` (`schema.prisma`) with no `workspaceId`, `departmentId`, or RBAC integration—while `PermissionScope.TEAM` silently mutates meaning between **Department** (`TasksService`), **1-hop Direct Reports** (`EmployeesService`), and **Combined Manager + Department** (`WorkloadService`, `ReportScopeService`).
2. **Scope enforcement is strong on search/list queries (`queryTasks`, `ReportScopeService`), yet bypassed on direct-ID and aggregation endpoints**: `TasksService.getTask`, `TasksService.getTaskActivity`, `ActivityFeedService.getWorkspaceActivity`, `ChecklistsService.listReviewQueue`, `EmployeesService.listEmployeeDocuments`/`downloadEmployeeDocument`, `AttendanceService.approveAttendance`, `AnalyticsService.getOperationalInsights`, `FilesController`, and `WorkspacesController.getModuleDisableImpact` omit scope, project-visibility, or permission checks.
3. **Notification event keys drift across producer/consumer registries**: `NotificationEngineService` dispatches **13+ underscore/prefixed event keys** (`task.status_changed`, `task.comment_added`, `project.member_added`, etc.) that fail exact lookup in `NotificationRegistryService.getDescriptor()` against dotted `CORE_NOTIFICATION_EVENTS` keys (`task.status.changed`, `task.comment.added`, etc.), silently collapsing recipients to `['TARGET_USER']` and bypassing workspace notification configurations.
4. **Org-level RBAC inheritance conflicts with workspace membership walls**: `AuthorizationService.can()` grants Org Owners `OWNER_ONLY_PERMISSIONS` across org workspaces and evaluates Org Member permissions without enforcing `PermissionScope` granularity, while `UserContextService`, `ProjectAccessService`, and `custom-field-visibility.ts` require an explicit `WorkspaceMembership`.

---

## 2. Quantified Audit Metrics

| Metric | Observed Value |
|---|---:|
| **Database Models (`backend/prisma/schema.prisma`)** | 256 models |
| **Prisma Migration Folders** | 35 migrations |
| **Backend Controllers & HTTP Route Handlers** | 62 controllers / 1,121 endpoints |
| **RBAC Permission Keys (`PermissionKey`)** | 230 keys (verified exact via mobile sync check) |
| **System Workspace Roles / Org Roles / Platform Roles / Project Roles** | 10 / 7 / 7 / 5 |
| **Notification Registry Event Descriptors (`CORE_NOTIFICATION_EVENTS`)** | 97 events |
| **Total Audit Findings Logged (`HIER-001` – `HIER-030`)** | 30 findings |
| — Critical Severity | 7 (`HIER-001` – `HIER-007`) |
| — High Severity | 11 (`HIER-008` – `HIER-018`) |
| — Medium Severity | 8 (`HIER-019` – `HIER-026`) |
| — Low Severity | 4 (`HIER-027` – `HIER-030`) |
| **Test Verification Executed** | Backend Unit: 43/43 suites (426 tests PASS); Backend Integration: 7/7 suites (33 tests PASS); Web Unit: 31/31 suites (160 tests PASS); Mobile Jest: 51/63 suites PASS (992 pass, 72 skipped in 12 live suites); TypeScript `tsc --noEmit`: Backend PASS, Web PASS, Mobile FAIL (6 errors in 4 test files) |
| **Live PostgreSQL Runtime Verification** | `POSTGRES_DOWN_OR_UNREACHABLE` — PostgreSQL E2E tests (`test/e2e/*postgres*`, `team-access.e2e-spec.ts`) NOT VERIFIED |

---

## 3. System Health Scorecard (18 Categories)

| # | Audit Category | Score / 100 | Status | Primary Evidence & Gaps |
|---|---|---:|---|---|
| 1 | Multi-Tenant Organization & Workspace Isolation | 78 | Fair | Strict `workspaceId` scoping in queries, but `WorkspacesController.getModuleDisableImpact` has no auth check and `OrganizationsService` suspends/removes fail to cascade to workspaces. |
| 2 | Organizational Hierarchy Model (`Org -> WS -> Dept -> Team -> Emp`) | 62 | Weak | `Team` is org-scoped and orphaned from workspaces/departments/RBAC; `Department` works well (recursive CTEs in Reports/Approvals) but hardcodes depth `> 5`. |
| 3 | Reporting Manager & Subordinate Graph Integrity | 58 | Weak | `EmployeesService` & `ReportScopeService` resolve only 1-hop direct reports (no indirect subordinates); `HierarchyService` skips cycle checks on `secondaryManagerId` and `teamLeadId`. |
| 4 | RBAC Permission Catalog & Guard Framework | 84 | Good | 230 permissions, explicit `DENY` overrides, owner-only ceiling, delegation ceiling checks. Weakened by `ORG_INHERITED` scope bypasses and uninvalidated dept/hierarchy caches. |
| 5 | Task Lifecycle & Direct-ID Access Control | 60 | Weak | `queryTasks()` enforces scopes cleanly; `getTask`, `getTaskActivity`, `createSubtask`, `createTask` (missing `TASK_ASSIGN`), and `ChecklistsService.listReviewQueue` bypass scope/project/assignee checks. |
| 6 | Project Access Control & Department Inheritance | 79 | Good | `ProjectAccessService` & `syncProjectsForDepartment` are solid; discrepancies exist for `PRIVATE` creator in `listProjects`, `evaluateBatchPermissions` guest bug, and partial custom override intersection. |
| 7 | Approval Engine v2 & Escalation Workflows | 88 | Strong | `ApproverResolverService`, self-approval blocks, delegation cycle checks, PostgreSQL locks, and `ApprovalWorkerService` seat repair are production-grade; legacy v1 adoption remains active. |
| 8 | HRMS (Employees, Attendance, Leave) Security | 64 | Weak | Leave & Employee listing filter properly, but `listEmployeeDocuments`, `downloadEmployeeDocument`, and `approveAttendance` omit `getEffectiveScope` / `visibleUserIds` enforcement. |
| 9 | Ideas & Idea Review Governance | 90 | Strong | `idea-visibility.ts` & `idea-rules.ts` centralize `PRIVATE`/`WORKSPACE`/`DEPARTMENTS` visibility and self-review blocks consistently across board, list, detail, and search. |
| 10 | Client Portal & External User Isolation | 86 | Good | `ClientPortalService` cleanly isolates external clients to `CLIENT_VISIBLE` / `SELECTED_CLIENTS` within enabled projects. Minor risk in empty `scopedProjectIds` check in notifications. |
| 11 | Notification System Architecture & Event Routing | 55 | Weak | `NotificationRecipientService` enforces privacy boundaries well, but 13+ dot-vs-underscore `eventKey` mismatches drop descriptors/recipients and bypass workspace config. |
| 12 | Real-Time Socket.IO & Outbox Reliability | 68 | Fair | Good session re-validation & `PRIVATE` workspace-room suppression; `SubscriptionService` skips `TASK_READ`/scope for non-project tasks, `revokeUserWorkspaceSubscriptions` over-evicts cross-workspace rooms, and non-tx outbox writes are non-retryable. |
| 13 | Reports & Report Center Security (`report-scope.service.ts`) | 85 | Good | Unified SQL `taskPredicate` blocks `PRIVATE` projects & private tasks cleanly; mixes `TEAM` and `DEPARTMENT` scopes and includes only 1-hop reporting subordinates. |
| 14 | Dashboards & Live Analytics Isolation | 61 | Weak | `DashboardStatisticsService` scopes well overall (except member dropdown fallback when `managedTeamScope` is empty); `AnalyticsService` (`getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview`) leaks `PRIVATE` project data. |
| 15 | Automations, AI & MCP Execution Boundaries | 72 | Fair | AI & MCP route through `TaskUnifiedService`/`TasksService` and respect RBAC; `AutomationsService` `ASSIGN_USER` & `ROUND_ROBIN` write directly to Prisma bypassing validation, project policies, and workspace bounds. |
| 16 | Web Frontend Access & Route Consistency | 79 | Good | Server-driven `navigation` + `RouteAccessGate` work well; `route-access.ts` omits guards on `/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks`, `/attendance`, `/leave`. |
| 17 | Mobile Frontend Capability Parity & Build Hygiene | 74 | Fair | Clean declarative `CAPABILITIES` map & 230/230 permission sync verified; lacks admin/client/custom-role surfaces and fails `tsc --noEmit` with 6 errors in test files. |
| 18 | Database Schema & Referential Integrity | 71 | Fair | Clean Prisma structure (256 models), good soft deletes on tasks/projects/depts; dangling soft refs on member removal (`reportingManagerId`, `DepartmentRoleAssignment`, `ProjectRoleAssignment`), missing self-reporting DB check constraint. |

---

## 4. Top 10 Critical & High Findings

1. **`HIER-001` (CRITICAL)**: Direct-ID task endpoints (`getTask`, `getTaskActivity`, `createSubtask`) and `ChecklistsService.listReviewQueue` fail to enforce `TASK_READ` `PermissionScope`, `projectAccess`, or `TASK_ASSIGN`, allowing horizontal/vertical privilege escalation by UUID.
2. **`HIER-002` (CRITICAL)**: `ActivityFeedService.getWorkspaceActivity` / `exportActivity` dumps up to 200 `taskActivity` and `projectActivity` records across `PRIVATE`/`RESTRICTED` projects to any member holding `ACTIVITY_VIEW`.
3. **`HIER-003` (CRITICAL)**: `EmployeesService` (`listEmployeeDocuments`, `downloadEmployeeDocument`) and `AttendanceService.approveAttendance` ignore `getVisibleUserIdsForScope()`, allowing `TEAM`-scoped managers to access private HR files and approve attendance workspace-wide.
4. **`HIER-004` (CRITICAL)**: `WorkspacesController.getModuleDisableImpact` has no `@CurrentUser` / workspace permission check; `FilesController.assertCanReadAsset` permits any workspace member (`WORKSPACE_READ`) to download `TASK_ATTACHMENT`, `EMPLOYEE_DOCUMENT`, or `PROJECT_FILE` assets by UUID.
5. **`HIER-005` (CRITICAL)**: Reporting hierarchy traversal is strictly 1-hop (`reportingManagerId: actorId`) in `EmployeesService`, `AuthorizationService`, and `ReportScopeService`, breaking indirect subordinate visibility across multi-tier org charts.
6. **`HIER-006` (CRITICAL)**: 13+ dot-vs-underscore `eventKey` mismatches between `NotificationEngineService` (`task.status_changed`, `task.comment_added`, `project.member_added`, etc.) and `NotificationRegistryService` (`task.status.changed`, `task.comment.added`, `project.member.added`) silently drop default recipients and workspace rules.
7. **`HIER-007` (CRITICAL)**: Organization suspension/removal (`OrganizationsService.suspendMember`/`removeMember`) does not revoke `WorkspaceMembership` or invalidate RBAC caches; `WorkspacesService.removeMember` leaves dangling subordinate `reportingManagerId` and role-assignment records.
8. **`HIER-008` (HIGH)**: `AuthorizationService.can()` and `computePermissionMatrix()` grant Org Owners unrestricted `PermissionScope.ALL` (including `OWNER_ONLY_PERMISSIONS`) and bypass `PermissionScope` evaluation on `ORG_INHERITED` permissions, while `UserContextService` and `ProjectAccessService` hide org workspaces from non-member Org Admins/Owners.
9. **`HIER-009` (HIGH)**: `Team`/`TeamMember` is org-only and unused by RBAC, Tasks, People, and HR, while `PermissionScope.TEAM` conflates Departments, Reporting Managers, and combined scopes inconsistently across modules.
10. **`HIER-013` & `HIER-015` (HIGH)**: Socket.IO `SubscriptionService.verifyTaskAccess` omits `TASK_READ`/scope checks on non-project tasks and `revokeUserWorkspaceSubscriptions` strips rooms across unrelated workspaces; `AutomationsService` bypasses assignee & project validation on `ASSIGN_USER` and aggregates `ROUND_ROBIN` counts globally across all workspaces.

---

## 5. Top 10 Quick Wins

1. **Normalize `NotificationEngineService` `directMap` & inline `eventKey`s** to match `CORE_NOTIFICATION_EVENTS` dotted keys and add a unit test verifying every emitted key resolves in `NotificationRegistryService.getDescriptor()` (`HIER-006`).
2. **Add `authz.assertPermission(userId, PermissionKey.SETTINGS_READ, { workspaceId })`** + `@CurrentUser('id')` to `WorkspacesController.getModuleDisableImpact` and restrict `FilesController` from serving `TASK_ATTACHMENT` / `EMPLOYEE_DOCUMENT` / `PROJECT_FILE` directly (`HIER-004`).
3. **Call `authz.invalidateAndNotify` on all mutations** in `DepartmentsService`, `HierarchyService`, and `OrganizationsService` (`HIER-012`, `HIER-007`).
4. **Filter `ActivityFeedService.getWorkspaceActivity` & `ChecklistsService.listReviewQueue`** by `ProjectAccessService.getAccessibleProjectIds()` and `TASK_READ` effective scope (`HIER-001`, `HIER-002`).
5. **Enforce `getVisibleUserIdsForScope()`** in `EmployeesService.listEmployeeDocuments`, `downloadEmployeeDocument`, and `AttendanceService.approveAttendance` (`HIER-003`).
6. **Add `projectAccess` + `validateActiveInternalAssignees` + `validateAssigneesForProject` to `TasksService.createSubtask`** and remove the duplicate `removeAssignee` call on `tasks.service.ts:7057-7058` (`HIER-010`, `HIER-026`).
7. **Fix `AnalyticsService.getOperationalInsights`** so `inScope` uses `projectAccess.getAccessibleProjectIds()` even when `scope === PermissionScope.ALL`, and add `TASK_READ` scope filtering (`HIER-016`).
8. **Scope `AutomationsService` `ROUND_ROBIN` count** to `{ workspaceId, task: { deletedAt: null, isArchived: false, status: { category: { notIn: ['DONE', 'CANCELLED'] } } } }` and validate `targetUserId` via `validateActiveInternalAssignees` (`HIER-015`).
9. **Fix `ProjectAccessService.evaluateBatchPermissions`** to filter `restrictedMember` projects against `scopedProjectSet` (`HIER-014`).
10. **Fix the 6 TypeScript test fixture errors** in `mobile-frontend` (`ai.test.ts`, `approvals.test.ts`, `infrastructure.test.ts`, `idempotency.test.ts`) so `mobile-frontend` `tsc --noEmit` passes 100% (`HIER-030`).

---

## 6. Direct Answers to the 10 Mandatory Audit Questions

1. **Can the current architecture cleanly model `Organization -> Workspace -> Department -> Team -> Manager -> Team Leader -> Employee`?**  
   **Partially / Not cleanly.** `Organization -> Workspace -> Department -> Employee` works well (supporting nested departments and department-level roles `HEAD`/`MANAGER`/`ASSISTANT_MANAGER`/`TEAM_LEAD`), and `Employee.reportingManagerId` + `EmployeeReportingRelationship` (`SECONDARY_MANAGER`, `TEAM_LEAD`) model reporting lines. However, `Team` (`TeamMember`) exists ONLY on `Organization` with zero links to `Workspace`, `Department`, or `Employee`, and RBAC `TEAM` scope ignores `Team` completely.

2. **Are organizational hierarchy (`Department`/`Team`) and reporting hierarchy (`ReportingManager`) cleanly separated or conflated?**  
   **Conflated.** `PermissionScope.TEAM` and `PermissionScope.DEPARTMENT` execute the exact same branch in `TasksService.applyFacetFiltersSortCountsAndPaginate`, `WorkloadService.workloadLimit`, and `ReportScopeService.scopeCondition`. Meanwhile, `EmployeesService` maps `TEAM` strictly to 1-hop `reportingManagerId` and `DEPARTMENT` to managed departments.

3. **Can a single user belong to multiple workspaces with distinct roles, multiple teams, and have a reporting manager who also reports upward?**  
   **Workspaces & multi-level managers: Yes; Multiple teams: Org-only.** Users hold separate `WorkspaceMembership` rows per workspace (each with its own `roleId`, `departmentId`, `reportingManagerId`). Org `TeamMember` allows multiple teams per user per org, disconnected from workspaces. Reporting chains (`Manager -> Senior Manager -> Dept Head`) can be stored, though queries in HR/Reports/RBAC only traverse 1 hop downward (`reportingManagerId = actorId`).

4. **Are indirect subordinates resolved correctly across the system?**  
   **No (`HIER-005`).** No service resolves transitive reporting subordinates (`Manager -> Team Lead -> Employee`). Only `Department` hierarchies are traversed recursively (in `ReportScopeService` SQL CTE, `ApprovalQueryService.ledDepartments` up to 10 hops, and `DepartmentsService` tree up to depth 5).

5. **Can self-reporting or circular reporting loops occur?**  
   **Self-reporting is blocked on primary manager, but multi-edge cycles CAN occur (`HIER-011`).** `HierarchyService.savePerson` validates cycles only on `reportingManagerId`, NOT on `secondaryManagerId` or `teamLeadId`. `EmployeesService.createOrLinkEmployee` does not invoke `assertNoReportingCycle`, and `AccountProvisioningService`/`InvitationsService` `reportingUserIds` assignments do not validate cycles against `reportingManagerId`.

6. **Is RBAC consistently enforced across all Backend APIs, Web UI, and Mobile UI?**  
   **Partially.** Core CRUD routes use `JwtAuthGuard` and `AuthorizationService.assertPermission()`, and Web/Mobile gate major navigation cleanly. However, `WorkspacesController.getModuleDisableImpact` lacks any permission guard, single-record task/HR/activity/file endpoints bypass `PermissionScope` or project checks, Web `route-access.ts` omits several gated routes, and Mobile omits client portal/custom roles/billing UIs.

7. **Can a lower-privileged role assign itself or others higher privileges, or assign tasks across unauthorized boundaries?**  
   **Privilege escalation via roles is well-blocked; cross-boundary task assignment is NOT (`HIER-010`).** `RolesService` + `AuthorizationService.validateDelegationCeiling` strictly prevent users from granting permissions or roles above their own ceiling (`OWNER_ONLY_PERMISSIONS`, system role protection). However, `TasksService.createTask` / `createSubtask` only assert `TASK_CREATE` and never verify `TASK_ASSIGN` or reporting relationships—allowing any user with `TASK_CREATE` to assign non-project tasks to any workspace member (unless bounded by a project's `taskAssignmentPolicy`).

8. **Do AI-created, Voice-created, WhatsApp-created, Automation-created, and MCP-created tasks obey identical authorization policies?**  
   **AI, Voice, and MCP: Yes (for creation); Automations: No (`HIER-015`); WhatsApp: Not Implemented (`HIER-023`).** `AiTaskCreatorService` (both text and voice), and `McpServerService` (`create_task`) delegate to `TaskUnifiedService.createUnifiedTasks`, enforcing the exact same policies as manual creation. `AutomationsService` bypasses `validateActiveInternalAssignees`, `validateAssigneesForProject`, and cross-workspace filters when running `ASSIGN_USER`. Inbound WhatsApp task creation does not exist.

9. **Are notifications strictly scoped so removed, transferred, or unauthorized users never receive leaked data or dead-end notifications?**  
   **Partially—with major reliability & privacy bugs (`HIER-006`, `HIER-014`).** `NotificationRecipientService` enforces active `WorkspaceMembership`, `expiresAt`, `PRIVATE` ideas, and `PRIVATE`/`RESTRICTED` projects. However, it mistakenly grants `ADMIN` `memberType` access to `PRIVATE` projects (unlike `ProjectAccessService`), fails to filter `scopedProjectIds: "[]"`, ignores `role.key` for `WORKSPACE_ADMINS`, and suffers from 13+ dot-vs-underscore `eventKey` mismatches that drop default recipients entirely.

10. **Is the platform safe for enterprise multi-tenant hierarchical rollout in its current state?**  
    **No — Conditional NO until Critical & High findings (`HIER-001`–`HIER-018`) are remediated.** Multi-organization tenancy isolation between separate orgs/workspaces is strong, and the Approval Engine / Ideas / Report Center v2 foundations are solid, but direct-ID task/HR/activity/file leaks, `ORG_INHERITED` scope bypasses, broken 13+ notification `eventKey` mappings, and 1-hop-only subordinate resolution present unacceptable enterprise security and functional gaps prior to remediation.

---

## 7. Cross-Reference to Detailed Audit Reports

- Architecture & Module Dependency Map → [01_CURRENT_ARCHITECTURE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/01_CURRENT_ARCHITECTURE.md)
- Organizational & Reporting Hierarchy → [02_HIERARCHY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/02_HIERARCHY_AUDIT.md)
- Complete RBAC Permission Matrix → [03_RBAC_PERMISSION_MATRIX.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/03_RBAC_PERMISSION_MATRIX.md)
- Task Creation, Visibility & Lifecycle → [04_TASK_ACCESS_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/04_TASK_ACCESS_AUDIT.md)
- Notification System & Event Routing → [05_NOTIFICATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/05_NOTIFICATION_AUDIT.md)
- Notification Recipient Matrix → [06_NOTIFICATION_RECIPIENT_MATRIX.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/06_NOTIFICATION_RECIPIENT_MATRIX.md)
- Approvals, Escalations & Delegations → [07_APPROVAL_ESCALATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/07_APPROVAL_ESCALATION_AUDIT.md)
- HRMS, Projects, Ideas & Clients → [08_HRMS_PROJECT_IDEAS_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/08_HRMS_PROJECT_IDEAS_AUDIT.md)
- API Surface Security Audit → [09_API_SECURITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/09_API_SECURITY_AUDIT.md)
- Prisma Schema & Referential Integrity → [10_DATABASE_INTEGRITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/10_DATABASE_INTEGRITY_AUDIT.md)
- Web & Mobile Parity Audit → [11_WEB_MOBILE_PARITY_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/11_WEB_MOBILE_PARITY_AUDIT.md)
- Real-Time, Outbox & Automation Audit → [12_REALTIME_AUTOMATION_AUDIT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/12_REALTIME_AUTOMATION_AUDIT.md)
- Test Execution & 30-Case Edge Matrix → [13_TEST_RESULTS.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/13_TEST_RESULTS.md)
- Recommended Target Architecture → [14_RECOMMENDED_ARCHITECTURE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/14_RECOMMENDED_ARCHITECTURE.md)
- 8-Phase Implementation Roadmap → [15_IMPLEMENTATION_ROADMAP.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/15_IMPLEMENTATION_ROADMAP.md)
- Consolidated Master Report → [MASTER_HIERARCHY_AUDIT_REPORT.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/audits/organizational-hierarchy/MASTER_HIERARCHY_AUDIT_REPORT.md)

<!-- ==================== END FILE: 00_EXECUTIVE_SUMMARY.md ==================== -->

---

<!-- ==================== BEGIN FILE: 01_CURRENT_ARCHITECTURE.md ==================== -->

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

<!-- ==================== END FILE: 01_CURRENT_ARCHITECTURE.md ==================== -->

---

<!-- ==================== BEGIN FILE: 02_HIERARCHY_AUDIT.md ==================== -->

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

<!-- ==================== END FILE: 02_HIERARCHY_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 03_RBAC_PERMISSION_MATRIX.md ==================== -->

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

<!-- ==================== END FILE: 03_RBAC_PERMISSION_MATRIX.md ==================== -->

---

<!-- ==================== BEGIN FILE: 04_TASK_ACCESS_AUDIT.md ==================== -->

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

<!-- ==================== END FILE: 04_TASK_ACCESS_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 05_NOTIFICATION_AUDIT.md ==================== -->

# 05 — Notification System Architecture & Security Audit

## 1. Mermaid Diagram #6 — Notification Event Pipeline & Failure Points

```mermaid
flowchart LR
    Emitter["Domain Service (Tasks, Projects, HR, Approvals)"] --> Outbox["OutboxService.recordEvent()"]
    Outbox -- "NO prismaTx: Marks PUBLISHED immediately (Non-retryable on fail!) [HIER-022]" --> Bus["In-Memory Event Subscribers"]
    Bus --> Engine["NotificationEngineService.registerOutboxSubscriptions()"]
    Engine -- "13+ Mismatched Underscore/Prefixed Keys! [HIER-006]" --> Lookup["NotificationRegistryService.getDescriptor(eventKey)"]
    Lookup -- "Returns UNDEFINED for mismatched keys!" --> Fallback["Fallback: desc?.defaultRecipients || ['TARGET_USER'] (Drops Assignees/Watchers/Managers!)"]
    Lookup -- "Matched Keys" --> Rules["NotificationRuleService + WorkspaceEventConfig"]
    Fallback --> Resolver["NotificationRecipientService.resolveRecipients()"]
    Rules --> Resolver
    Resolver --> PrivCheck["Privacy Boundaries: Active Mem + PRIVATE Idea + PRIVATE/RESTRICTED Project (Bug: ADMIN allowed on PRIVATE, [] scopedProjectIds skipped!) [HIER-014]"]
    PrivCheck --> Policy["NotificationPolicyService (Per-user prefs, Quiet Hours, Daily/Weekly Digest)"]
    Policy --> Delivery["NotificationDeliveryService (IN_APP -> Socket.IO user:{id}, EMAIL SMTP, WHATSAPP Cloud, PUSH)"]
```

---

## 2. Subsystem Evaluation

### 2.1 Event Coverage & Registry Drift (`HIER-006` — CRITICAL)
`CORE_NOTIFICATION_EVENTS` (`backend/src/modules/notifications/constants/notification-event-registry.ts`) defines **97 event descriptors** across Tasks (`23`), Approvals (`17`), Projects (`11`), People/HR/Depts (`11`), Ideas (`8`), Reports (`4`), Workspace/Account (`6`), Billing/SaaS (`11`), and AI (`6`).

**Critical Defect Verified in Code (`NotificationEngineService` vs `NotificationRegistryService`)**:
`NotificationRegistryService.getDescriptor(eventKey)` (`notification-registry.service.ts:42-44`) runs an exact `Map.get(eventKey)` lookup with **zero normalization**. Meanwhile, `NotificationEngineService.registerOutboxSubscriptions` (`notification-engine.service.ts:187-390`) and deadline sweep (`lines 135, 151`), `ChecklistsService` (`line 1864`), and `WorkspacesService` (`lines 951, 958`) emit **13+ mismatched keys**:

| Outbox Event / Producer | Dispatched `eventKey` in Engine / Caller | Real Registry Key in `CORE_NOTIFICATION_EVENTS` | Impact of Mismatch |
|---|---|---|---|
| `comment.created` | `task.comment_added` | `task.comment.added` | Descriptor `undefined` → falls back to `['TARGET_USER']` (drops `TASK_ASSIGNEE`, `TASK_OWNER`, `TASK_WATCHERS`)! |
| `comment.mention.created` | `task.user_mentioned` | `task.user.mentioned` | Descriptor `undefined`; templates & workspace rules skipped (`overrideRecipientTypes: ['MENTIONED_USERS']` saves mention recipients, but templates fail). |
| `task.status.changed` | `task.status_changed` | `task.status.changed` | Descriptor `undefined` → `['TARGET_USER']` with `targetUserId=null` → **0 recipients notified** without custom rules! |
| `task.updated` (priority) | `task.priority_changed` | `task.priority.changed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `task.updated` (dueDate) | `task.due_date_changed` | `task.due_date.changed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `task.checklist.updated` / `checklists.service.ts:1864` | `task.checklist_completed` | `task.checklist.completed` | Same: descriptor `undefined` → **0 recipients notified**! |
| `department.member.added` | `department.member_added` | `department.member.added` | Descriptor `undefined` (rescued only by `p.userId` explicit push). |
| `project.member.added` | `project.member_added` | `project.member.added` | Descriptor `undefined`! |
| `project.status.changed` / `intellix.service:462` | `project.status_changed` | `project.status.changed` | Descriptor `undefined` → `['TARGET_USER']` → **0 project members notified**! |
| `NotificationEngineService:135` | `project.deadline_approaching` | `project.deadline.approaching` | Descriptor `undefined` → **0 recipients notified**! |
| `milestone.completed` | `project.milestone_completed` | `milestone.completed` | Descriptor `undefined` → **0 recipients notified**! |
| `NotificationEngineService:151` | `project.milestone_overdue` | `milestone.overdue` | Descriptor `undefined` → **0 recipients notified**! |
| `workspaces.service.ts:958` | `workspace.ownership_transferred` | `workspace.ownership.transferred` | Descriptor `undefined`! |
| `client.invitation.accepted` | `client.invitation_accepted` | *(Not in registry)* | Descriptor `undefined`! |
| `task.client_request.created` | `task.client_request` | *(Not in registry)* | Descriptor `undefined`! |
| `approval.decided` | `approval.decision` | *(Not in registry; registry has `.approved`/`.rejected`/`.changes_requested`)* | Descriptor `undefined`! |

Additionally, multiple registry events have **no active producer emission** (`employee.department.changed`, `employee.role.changed`, `department.manager.changed`, `department.workload.exceeded`, `task.reassigned` on single task reassignment, `workspace.permission.changed`, `ai.*` via outbox).

---

### 2.2 Hierarchy & Privacy Boundary Checks (`NotificationRecipientService`)
`NotificationRecipientService.resolveRecipients` (`notification-recipient.service.ts:43-394`) performs real DB resolution and enforces several important boundaries:
- **Positive Controls**:
  - Verifies `User.status === 'ACTIVE'` and `deletedAt === null`.
  - Verifies active `WorkspaceMembership` (`status === 'ACTIVE'` and `expiresAt > now`). Removed/suspended/expired members are filtered out cleanly at lines 328–331.
  - Enforces `PRIVATE` idea boundary (`authorId`, `assigneeId`, `reviewerId`, `followers` only; lines 334–341).
  - Enforces self-suppression (`actorId` excluded unless `ACTOR` explicitly requested or `suppressSelf === false`).
- **Security & Accuracy Gaps**:
  1. **`PRIVATE` Project Leak to Workspace Admins (`HIER-014`)**: Lines 344–346 check `isAdminOrOwner = mem?.memberType === 'OWNER' || mem?.memberType === 'ADMIN'` and allow `ADMIN` into `PRIVATE` project notifications, contradicting `ProjectAccessService` (which excludes non-member Workspace Admins from `PRIVATE` projects). Also checks `mem?.memberType` rather than `mem?.role?.key`.
  2. **Empty `scopedProjectIds` Guest Bypass (`HIER-022`)**: Line 363 `if (Array.isArray(allowedP) && allowedP.length > 0 && !allowedP.includes(effectiveProjId))` skips filtering when `scopedProjectIds` is `'[]'` (an invited guest with zero assigned projects!). Same pattern for `scopedTaskIds` on line 373 (`length > 0`).
  3. **`WORKSPACE_ADMINS` Lookup Defect**: Line 257 queries `memberType: { in: ['OWNER', 'ADMIN'] }` instead of `role: { key: { in: ['OWNER', 'ADMIN'] } }`.
  4. **Reporting Manager 1-Hop Limit**: Lines 229–241 resolve only direct `reportingManagerId` (no `SECONDARY_MANAGER`, no `TEAM_LEAD`, no multi-level escalation upward).

---

### 2.3 Delivery, Preferences, Quiet Hours, Unread Counts & Deep Links
- **Channels**: In-App (`NotificationsService` + Socket.IO `notification.created`), Email (`SmtpTransportService`), WhatsApp (`IntellixService` / workspace Cloud connection), Push (`PushTransportService`).
- **Quiet Hours & Digests**: Implemented timezone-aware inside `NotificationEngineService:639-723` (`NotificationSchedule` `QUIET_HOURS_DEFERRED`, `DIGEST_DAILY`, `DIGEST_WEEKLY`).
- **Unread Sync & Snooze/Archive**: `NotificationsService` correctly groups unread counts by `workspaceId`, filters out active snoozes (`snoozedUntil > now`) and `archivedAt != null`, verifies `notif.recipientUserId === userId` on every read/unread/archive/snooze mutation, and emits `notification.read` + `notification.unread_count` over Socket.IO.
- **Deep Link Gap (`HIER-027`)**: Notification payloads embed static `/tasks/{{resource_id}}` deep links; clicking them triggers frontend/mobile navigation, where target authorization relies on the destination endpoint (safe on `queryTasks` / `ProjectAccessService`, **unsafe on `getTask` / `getTaskActivity` due to `HIER-001`**). Deferred replays check deleted/archived status for `TASK`, but previously delivered inbox notifications retain old titles if a user is later removed from a `PRIVATE` project.

---

### 2.4 Outbox Non-Transactional Reliability Gap (`HIER-022`)
In `OutboxService.recordEvent` (`outbox.service.ts:76-100`), callers that invoke `recordEvent(...)` **without a `prismaTx`** mark the `OutboxEvent` row `status: 'PUBLISHED'` immediately while running `this.dispatchToHandlers(fullEvent).catch(...)` asynchronously. Any handler failure or process restart permanently drops notification and automation delivery without dead-letter retry.

<!-- ==================== END FILE: 05_NOTIFICATION_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 06_NOTIFICATION_RECIPIENT_MATRIX.md ==================== -->

# 06 — Complete Notification Recipient Resolution Matrix

This matrix audits every major organizational, task, project, approval, HR, idea, automation, and billing notification event against the **actual codebase** (`notification-event-registry.ts`, `notification-engine.service.ts`, `notification-recipient.service.ts`, `approvals`, `hr`, `reports`, `tasks`, `projects`, `workspaces`).

> **Note**: Where **Actual Emitted EventKey** differs from **Registry Key** (`HIER-006`), `NotificationRegistryService.getDescriptor()` returns `undefined`, falling back to `['TARGET_USER']` and dropping the intended `defaultRecipients` unless overridden by explicit `recipientUserIds` in the payload.

| Domain & Trigger | Registry EventKey | Actually Emitted Key | Event Initiator | Primary Recipient(s) (Registry Default) | Reporting Manager / Team Lead / Dept Head | Watchers / Reviewers / Fallback | Excluded Users (Enforced?) | Status & Finding |
|---|---|---|---|---|---|---|---|---|
| **Task Assigned** | `task.assigned` | `task.assignee.added` → `task.assigned` | Assigner (`actorId`) | `TASK_ASSIGNEE` | Not in default; configurable via Workspace Event Matrix | Actor suppressed (`suppressSelf: true`) | Suspended/Removed WS members, External Clients, out-of-scope Guests | **PASS** (except empty `scopedProjectIds: "[]"` bug `HIER-022`) |
| **Task Reassigned** | `task.reassigned` | *Not emitted separately* (uses `task.assignee.added`) | Actor | `TASK_ASSIGNEE`, `TASK_OWNER` | None | N/A | N/A | **MISSING EMITTER (`HIER-022`)** |
| **Task Updated** | `task.updated` | `task.updated` | Editor | `TASK_ASSIGNEE`, `TASK_WATCHERS` | None | Excludes self; PRIVATE/RESTRICTED project checked | Same + `ADMIN` wrongly allowed on `PRIVATE` proj (`HIER-014`) | **PARTIAL (`HIER-014`)** |
| **Task Status Changed** | `task.status.changed` | `task.status.changed` → **`task.status_changed`** | Actor | Intended: `TASK_ASSIGNEE`, `TASK_CREATOR`, `TASK_WATCHERS` | None | **BROKEN: Resolves `['TARGET_USER']` = 0 users!** | Actor suppressed | **FAIL (`HIER-006`)** |
| **Task Priority Changed** | `task.priority.changed` | `task.updated` → **`task.priority_changed`** | Actor | Intended: `TASK_ASSIGNEE`, `TASK_OWNER` | None | **BROKEN: Resolves `['TARGET_USER']` = 0 users!** | Actor suppressed | **FAIL (`HIER-006`)** |
| **Task Due Date Changed** | `task.due_date.changed` | `task.updated` → **`task.due_date_changed`** | Actor | Intended: `TASK_ASSIGNEE`, `TASK_OWNER` | None | **BROKEN: Resolves `['TARGET_USER']` = 0 users!** | Actor suppressed | **FAIL (`HIER-006`)** |
| **Task Due Soon / Today** | `task.due_soon`, `task.due_today` | `task-reminders.service.ts` | System | `TASK_ASSIGNEE` (`TARGET_USER`) | Escalation policies only | Deduplicated via `occurrenceKey` | Inactive / deleted tasks suppressed | **PASS** |
| **Task Overdue** | `task.overdue` | `NotificationEngineService` sweep → `task.overdue` | System | `TASK_ASSIGNEE`, `TASK_OWNER`, `REPORTING_MANAGER` | **Yes (1-hop `reportingManagerId` only, misses indirect / secondary)** | Triggers escalation ladder | Suspended/inactive members filtered | **PARTIAL (`HIER-005`)** |
| **Task Completed** | `task.completed` | `task.completed` → `task.completed` | Completer | `TASK_CREATOR`, `TASK_OWNER`, `TASK_WATCHERS` | Not in default | Auto-cancels pending task schedules & escalations | Actor suppressed | **PASS** |
| **Task Reopened / Cancelled** | `task.reopened`, `task.cancelled` | `task.status.changed` → `task.reopened` / `task.cancelled` | Actor | `TASK_ASSIGNEE`, `TASK_OWNER`, `TASK_WATCHERS` | None | Auto-cancels escalations on cancel | Actor suppressed | **PASS** |
| **Task Archived** | `task.archived` | `task.updated` → `task.archived` | Actor | `TASK_ASSIGNEE`, `TASK_OWNER` | None | Auto-cancels escalations | Actor suppressed | **PASS** |
| **Task Comment Added** | `task.comment.added` | `comment.created` → **`task.comment_added`** | Commenter | Intended: `TASK_ASSIGNEE`, `TASK_OWNER`, `TASK_WATCHERS` | None | **BROKEN: Resolves `['TARGET_USER']` = 0 users!** | Non-members / Private proj filtered | **FAIL (`HIER-006`)** |
| **User Mentioned (Task)** | `task.user.mentioned` | `comment.mention.created` → **`task.user_mentioned`** | Author | `MENTIONED_USERS` (via `overrideRecipientTypes`) | None | Descriptor `undefined` (loses template!) | Filtered by `resolveRecipients` privacy boundaries | **PARTIAL (`HIER-006`)** |
| **Checklist Completed / Reviewed** | `task.checklist.completed` | `checklists.service` / Outbox → **`task.checklist_completed`** | Submitter / Reviewer | Intended: `TASK_ASSIGNEE`, `TASK_CREATOR`, `TASK_WATCHERS` | None | **BROKEN: Descriptor `undefined` (`HIER-006`)!** (Direct notify works for `task.checklist_completed` caller w/ `recipientUserIds`) | Self suppressed | **FAIL (`HIER-006`)** |
| **Approval Requested / Pending** | `approval.requested`, `approval.pending`, `approval.level_activated` | `approval.requested`, `approval.pending`, `approval.level_activated` | Submitter / Engine | `ASSIGNED_APPROVER` (v2 active stage pending seats) | Resolved via `ApproverResolverService` (Primary/Secondary/2nd-level/Dept Head/Lead) | Excludes performers if `independent: true`; auto-delegates | Inactive / suspended / terminated / external if disabled | **PASS** |
| **Approval Decisions** | `approval.approved`, `approval.rejected`, `approval.changes_requested` | `approval.*` + `approval.decided` → **`approval.decision`** | Approver | `TARGET_USER` (`requestedById` / `performerIds`) | Notify chain configurable | Cancels approval schedules & escalations | Approver self-suppressed | **PARTIAL (`approval.decision` key missing)** |
| **Approval Escalated / Reassigned / Delegated / Blocked** | `approval.escalated`, `approval.reassigned`, `approval.delegated`, `approval.blocked` | Same exact keys from `ApprovalEngineService.notify()` | Engine / Worker / Admin | Resolved target escalations / new delegate / workspace admins (on blocked) | `NOTIFY_MANAGER` / `NOTIFY_DEPARTMENT_HEAD` / `NEXT_REVIEWER` | `NotificationRecipientService` + explicit `recipientUserIds` | Suspended / inactive seats auto-repaired by `ApprovalWorkerService` | **PASS** |
| **Project Created / Completed** | `project.created`, `project.completed` | `project.created`, `project.completed` | Creator / System | `PROJECT_MEMBERS`, `PROJECT_OWNER` | `PROJECT_MANAGER` | `PRIVATE` project excludes non-members | Client isolation except client-portal updates | **PARTIAL (`HIER-014`)** |
| **Project Member Added / Status Changed / Deadline / Milestone** | `project.member.added`, `project.status.changed`, `project.deadline.approaching`, `milestone.completed`, `milestone.overdue` | **`project.member_added`**, **`project.status_changed`**, **`project.deadline_approaching`**, **`project.milestone_completed`**, **`project.milestone_overdue`** | Actor / Sweep | Intended: `TARGET_USER`, `PROJECT_MEMBERS`, `PROJECT_OWNER` | `PROJECT_MANAGER` | **BROKEN: All 5 keys mismatch Registry -> descriptor `undefined`!** | Same | **FAIL (`HIER-006`)** |
| **Employee Invited / Joined / Role / Dept / Manager Changed** | `employee.invited`, `employee.joined_workspace`, `employee.department.changed`, `employee.role.changed`, `department.manager.changed` | `member.invitation.accepted`, **`department.member_added`**; Role/Dept/Manager change events **not emitted via Outbox** | Admin / Inviter | `TARGET_USER` / `WORKSPACE_ADMINS` | Dept Head (`DEPARTMENT_MANAGER`) | Missing events for role/dept/manager changes! | Old manager still cannot access after change (except cached 15s: `HIER-012`) | **FAIL (`HIER-006`, `HIER-022`)** |
| **Leave Requested / Decided** | `leave.requested`, `leave.decided` | `leave.requested`, `leave.decided` | Employee / Approver | `REPORTING_MANAGER` + HR / Employee (`leave.decided`) | Direct 1-hop reporting manager + HR role members | `LeaveService` dispatches directly | Excludes self | **PARTIAL (`HIER-005` 1-hop manager)** |
| **Attendance Exceptions** | *(Not in registry)* | *None* | N/A | N/A | N/A | No dedicated attendance anomaly notification event | N/A | **GAP** |
| **Ideas (Shared, Voted, Comment, Approved, Rejected, Converted)** | `idea.shared`, `idea.voted`, `idea.comment.added`, `idea.approved`, `idea.rejected`, `idea.converted_to_task` | Handled by `IdeasService` / `IdeaReviewService` (`idea.changed` for realtime; review/comments check `ideaVisibilityWhere`) | Author / Reviewer / Voter | Author, Assignee, Reviewer, Followers | Dept managers (if `DEPARTMENTS`) | **Strictly blocks `PRIVATE` ideas from non-authors (`notification-recipient.service.ts:334-341`)** | Unauthorized department/member filtered | **PASS** |
| **Reports (Ready, Shared, Scheduled)** | `report.ready_for_download`, `report.generation.failed`, *(shared/scheduled use `report.shared` / `report.scheduled_sent`)* | Exact / direct calls in `ReportsService` & `ReportWorkerService` | Generator / Scheduler | `TARGET_USER` / share recipients | None | Validates recipient workspace membership & actor scope in Report Center | External recipients prevented from accessing internal reports | **PASS (Report Center)** |
| **Workspace Ownership Transfer** | `workspace.ownership.transferred` | **`workspace.ownership_transferred`** | Owner | Intended: `TARGET_USER`, `WORKSPACE_ADMINS` | None | Explicit `recipientUserIds` used in `WorkspacesService` | Mismatched registry key (`HIER-006`) | **PARTIAL (`HIER-006`)** |
| **Platform Announcements** | `system.critical_announcement` | `AnnouncementsService` | Platform Admin | Targeted by Audience (`ALL`, `WORKSPACES`, `PLANS`, `ROLES`) | None | Separate from workspace events (`bypassQuota` mandatory) | Inactive/deleted users excluded | **PASS** |
| **Automation Failures** | *(Not in registry)* | Error logged in `AutomationExecution` + `AutomationActionExecution` only | System | None (Silent in-app failure unless Support Diagnostics!) | None | **No owner/admin notification dispatched on `AutomationExecution.status = FAILED`!** | N/A | **GAP** |

<!-- ==================== END FILE: 06_NOTIFICATION_RECIPIENT_MATRIX.md ==================== -->

---

<!-- ==================== BEGIN FILE: 07_APPROVAL_ESCALATION_AUDIT.md ==================== -->

# 07 — Approval Chains, Escalations & Delegations Audit

## 1. Mermaid Diagram #7 — Approval Engine v2 Resolution, Decision & Escalation Flow

```mermaid
flowchart TD
    Gate["ApprovalGateService.guard() (Checkpoints: CREATION, START, ASSIGNMENT, STATUS, REOPEN, MILESTONE, COMPLETION)"] --> Submit["ApprovalEngineService.submit()"]
    Submit --> Rules["ApprovalRulesService.select() (Priority & Scope-matched Published Rules)"]
    Rules --> Graph["Begin Stage Graph Execution"]
    Graph --> Resolve["ApproverResolverService.resolve()"]

    subgraph Targets["Candidate Resolution Order"]
        R1["TASK_CREATOR, REPORTING_MANAGER, MANAGERS_MANAGER (2-hop), SECONDARY_MANAGER, TEAM_LEAD"]
        R2["DEPARTMENT_HEAD / MANAGER / ASSISTANT_MANAGER / LEAD / QUALITY_REVIEWER / BACKUP_APPROVER"]
        R3["PROJECT_OWNER / MANAGER / LEAD / REVIEWER / APPROVER"]
        R4["WORKSPACE_OWNER / ADMIN / ROLE / MEMBER / EXTERNAL_CLIENT"]
    end

    Resolve --> Targets
    Targets --> Problem{"problem() check: independent (not performer)? active user/WS/employee? holds APPROVAL_DECIDE?"}
    Problem -- Eligible --> DelCheck["delegate(): Follow active ApprovalDelegation <= 5 hops (Dept/Project/Type scoped)"]
    Problem -- Ineligible --> Fallback["Try Ordered Fallback Refs (up to 8) -> Else BLOCK Stage & Notify Workspace Admins"]
    DelCheck --> Seat["Create ApprovalStageApprover (PENDING) + Audit + Outbox"]

    Seat --> Worker["ApprovalWorkerService (10s tick): Deadlines -> runDue() / Actions -> recover() / Every 30s -> Expire Delegations + SQL repairSeat()"]
    Worker --> Escalation["escalate(): REMIND, NOTIFY_MANAGER, NOTIFY_DEPT_HEAD, NOTIFY_ADMIN, REASSIGN_BACKUP, ADD_APPROVER, NEXT_REVIEWER, BLOCK, MARK_OVERDUE"]
```

---

## 2. Strengths Identified (Approval Engine v2)

Inspection of `approvals/` (`approval-engine.service.ts`, `approver-resolver.service.ts`, `approval-query.service.ts`, `approval-actions.service.ts`, `approval-worker.service.ts`, `approvals.service.ts`, `approval-gate.service.ts`) confirms one of the strongest subsystems in the codebase:

1. **Strict Anti-Self-Approval (`independent`)**: `ApproverResolverService.problem()` (`approver-resolver.service.ts:274`), `ApprovalEngineService.decide():859-860`, and `ApprovalEngineService.override():1206` block task performers (`performerIds`) from deciding or overriding their own work (`SELF_APPROVAL_DISALLOWED`).
2. **Real-Time Seat Integrity & Worker Self-Healing**: `ApprovalWorkerService.tick()` (`approval-worker.service.ts:55-67`) queries PostgreSQL every 30s for `PENDING` seats whose user became inactive, deleted, suspended, expired, or terminated (`SUSPENDED`/`DEACTIVATED`/`TERMINATED`), or whose temporary `ApprovalDelegation` expired, and calls `engine.repairSeat(seatId)` to re-resolve or unblock.
3. **Delegation Safety**: `ApprovalsService.createDelegation()` (`approvals.service.ts:779-819`) validates active workspace memberships (blocking `GUEST` & `EXTERNAL_CLIENT`), requires the delegate to hold `PermissionKey.APPROVAL_DECIDE`, prevents self-delegation, acquires a `pg_advisory_xact_lock`, and traverses active overlapping delegations to reject cycles (`CIRCULAR_DELEGATION`).
4. **Concurrency & Transactional Locking**: Decisions, overrides, handovers, and escalations run inside serializable/locked transactions (`lockRequest(tx, requestId)`), check `submissionVersion` and material field drift (`drift(peek)` -> invalidates stale approvals), and enqueue automatic post-approval actions (`ApprovalActionExecution`) with attempt limits (`MAX_ATTEMPTS = 6`).
5. **External Client Segregation**: External client seats (`isExternal = true`) cannot decide via internal API (`USE_CLIENT_PORTAL` at `approval-engine.service.ts:857`), and must decide through `ClientPortalService.decideApproval`, which feeds back into `ApprovalEngineService.clientDecided()`.
6. **Idea Review Segregation**: `ApprovalEngineService.load()` blocks `module === 'IDEA'` (`USE_IDEA_REVIEW`), ensuring Ideas follow strict `ideaVisibilityWhere` + `canReviewIdea` rules inside `IdeaReviewService`.

---

## 3. Identified Gaps & Risks

### 3.1 Reporting Hierarchy Coupling & Single-Hop Limitations (`HIER-005`, `HIER-026`)
- `ApproverResolverService.managerOf()` resolves direct manager (`Employee.reportingManagerId || WorkspaceMembership.reportingManagerId`) cleanly, and `MANAGERS_MANAGER` resolves 2 hops (`managerOf(managerOf(userId))`).
- However, `NEXT_REVIEWER` escalation (`approval-engine.service.ts:1174-1178`) only climbs **1 hop** above pending approvers (`resolver.managerOf(wsId, pending.userId)`), falling back immediately to `WORKSPACE_ADMIN` / `WORKSPACE_OWNER` rather than walking higher up the org hierarchy if a middle manager is unavailable/excluded.
- `ApproverResolverService.departmentsFor` falls back to the oldest `DepartmentMember` (`orderBy: { joinedAt: 'asc' }`) when `workspaceMembership.departmentId` is unset (`HIER-026`).

### 3.2 Legacy Approvals v1 Adoption (`HIER-029` — LOW)
- **Affected Component**: `ApprovalWorkerService.onApplicationBootstrap:27-29`, `NotificationRecipientService.resolveRecipients:123-146`
- **Root Cause**: On every server boot, `ApprovalWorkerService` attempts `convertLegacy()` and `adoptLegacy()`, while `NotificationRecipientService` retains fallback parsing for v1 `workflow.stages` JSON. Dual-path logic increases maintenance surface for stale approvals.
- **Remediation**: Verify migration completion in production DB, archive v1 schemas once adopted count reaches 0, and deprecate the v1 parser branches.

### 3.3 Checklist & Task Proof Review Independence vs `ApprovalEngine`
- **Observation**: `TaskCompletionEngineService.reviewCompletionProof()` (`task-completion-engine.service.ts:1446-1559`) and `reviewLocationException()` (`1757-1815`) require `PermissionKey.TASK_APPROVE`, and `reviewLocationException` blocks self-review (`LOCATION_SELF_REVIEW` at line 1779). However, `reviewCompletionProof()` only checks `TASK_APPROVE` at workspace scope—**without checking `projectAccess` (`assertProjectAction`), `TASK_APPROVE` `PermissionScope`, or whether the reviewer is the submitter** (`task-completion-engine.service.ts:1452-1454`!).
- **Added to Finding Tracker**: Tracked alongside `HIER-001` / `HIER-010` remediation for unified `Tasks` & `CompletionEngine` authorization checks.

<!-- ==================== END FILE: 07_APPROVAL_ESCALATION_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 08_HRMS_PROJECT_IDEAS_AUDIT.md ==================== -->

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

<!-- ==================== END FILE: 08_HRMS_PROJECT_IDEAS_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 09_API_SECURITY_AUDIT.md ==================== -->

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

<!-- ==================== END FILE: 09_API_SECURITY_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 10_DATABASE_INTEGRITY_AUDIT.md ==================== -->

# 10 — Database Schema & Referential Integrity Audit

## 1. Prisma Schema Overview

- **Source File**: `backend/prisma/schema.prisma` (`6,671` lines, `256` models)
- **Migration History**: `35` migration directories under `backend/prisma/migrations/`
- **Core Hierarchy Models**: `Organization`, `OrganizationMembership`, `Team`, `TeamMember`, `Workspace`, `WorkspaceMembership`, `Department`, `DepartmentMember`, `DepartmentRoleAssignment`, `Employee`, `EmployeeReportingRelationship`, `Project`, `ProjectMember`, `ProjectDepartment`, `ProjectAccessRole`, `Role`, `Permission`, `RolePermission`, `UserPermissionOverride`, `ApprovalWorkflow`, `ApprovalRequest`, `ApprovalRequestStage`, `ApprovalStageApprover`, `ApprovalDelegation`, `OutboxEvent`, `Notification`, `NotificationDelivery`, `NotificationSchedule`, `NotificationEscalationState`.

---

## 2. Database Integrity & Schema Findings

### 2.1 Orphaned / Disconnected Schema Structures (`HIER-009`)
- **`Team` & `TeamMember`**: Modeled strictly under `Organization` (`organizationId`) without `workspaceId`, `departmentId`, or `parentTeamId`. No foreign keys connect `Team` to `Department`, `Employee`, `Task`, `Project`, `ApprovalWorkflow`, or `PermissionScope.TEAM`.

### 2.2 Duplicated Sources of Truth Across Tables
| Attribute | Duplicated Locations in `schema.prisma` | Divergence Risk |
|---|---|---|
| **Reporting Manager** | `Employee.reportingManagerId` AND `WorkspaceMembership.reportingManagerId` (+ `EmployeeReportingRelationship` for `SECONDARY_MANAGER` / `TEAM_LEAD`) | `ApproverResolverService` checks `Employee || WorkspaceMembership`; `EmployeesService` updates both on `updateEmployee` but `AccountProvisioning` / `Invitations` can diverge; `WorkspacesService.removeMember` does not clear subordinates' `reportingManagerId` (`HIER-007`). |
| **Primary Department** | `Employee.departmentId`, `WorkspaceMembership.departmentId`, AND `DepartmentMember` (join table) | `ApproverResolverService` checks `WorkspaceMembership.departmentId` with oldest `DepartmentMember` fallback, while `TasksService.resolveUserDepartmentIds` unions `DepartmentMember` + `Employee.departmentId`. |
| **Department Leadership** | `Department.managerId`, `DepartmentMember.departmentRole`, AND `DepartmentRoleAssignment.role` (`HEAD`, `MANAGER`, `ASSISTANT_MANAGER`, `TEAM_LEAD`, `QUALITY_REVIEWER`, `BACKUP_APPROVER`) | Dual representation; `ApproverResolverService` & `ApprovalQueryService` have fallback code checking both `DepartmentRoleAssignment` and `Department.managerId`. |
| **Workspace Role vs MemberType** | `WorkspaceMembership.roleId` (`Role.key`) AND `WorkspaceMembership.memberType` (`string`) | `NotificationRecipientService:257,345` filters admins using `memberType` (`OWNER`/`ADMIN`) rather than `role.key`, failing if a role is changed or customized via `roleId`. |

### 2.3 Missing Database Constraints & Referential Cleanups (`HIER-007`, `HIER-011`, `HIER-018`, `HIER-019`)
1. **No DB `CHECK` constraint preventing `reportingManagerId = userId`**: Relying solely on application checks allows bulk seeds or raw queries to create self-reporting rows (`EmployeesService.createOrLinkEmployee` also omits `assertNoReportingCycle`).
2. **No DB constraint or application guard verifying `Department.parentDepartmentId` belongs to the same `workspaceId`**: Confirmed in `DepartmentsService.updateDepartment:591-593` (`HIER-019`).
3. **No cascade cleanup on `WorkspaceMembership` removal (`HIER-007`)**: Subordinates' `reportingManagerId`, `EmployeeReportingRelationship` (`userId` or `managerUserId`), `DepartmentRoleAssignment`, and `ProjectRoleAssignment` remain dangling until manually edited or asynchronously swept (for approvals).
4. **Notification & Outbox Resilience**:
   - `OutboxService.recordEvent` outside a transaction writes `status: 'PUBLISHED'` immediately before async handler execution (`HIER-022`), bypassing the retry/dead-letter poller (`attempts < 5 -> DEAD_LETTER`).
   - `NotificationDelivery` idempotency keys (`deliv:${eventKey}:...`) properly prevent duplicate external sends, and `NotificationSchedule` cleans up deferred deliveries cleanly on `task.completed` / `approval.approved`.

### 2.4 Soft-Delete Consistency
- `Workspace`, `Department`, `Employee`, `Project`, `Task`, `TaskComment`, `TaskAttachment`, `User` implement `deletedAt` soft deletes consistently in major read queries (`deletedAt: null`), though `DepartmentsService.updateDepartment` fails to check `deletedAt: null` on a newly assigned `parentDepartmentId` (`HIER-019`).
- `WorkspacesService.removeMember` / `OrganizationsService.removeMember`: Removal deletes `WorkspaceMembership` / `OrganizationMembership` while preserving historical `AuditLog`, `TaskActivity`, `ApprovalDecision`, and soft-deleted `Employee` records (good for auditability, provided stale operational references like `reportingManagerId` and role assignments are cleared cleanly).

<!-- ==================== END FILE: 10_DATABASE_INTEGRITY_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 11_WEB_MOBILE_PARITY_AUDIT.md ==================== -->

# 11 — Web & Mobile Cross-Platform Consistency & Parity Audit

## 1. Mermaid Diagram #8 — Cross-Platform Context, Navigation & Enforcement Flow

```mermaid
flowchart LR
    API["Backend API (/me/context, /workspaces/:id/permissions, Domain Endpoints)"] --> WebCtx["Web: WorkspaceContext.tsx (activePermissions, matrix, securityContext, navigation)"]
    API --> MobCtx["Mobile: WorkspaceContextStore (ConfirmedScope + OrganizationAnswers)"]

    WebCtx --> WebRoute["Web: RouteAccessGate -> ROUTE_PERMISSIONS (15 prefixes gated; /approvals, /ideas, /clients, /tasks missing! [HIER-024])"]
    WebCtx --> WebUI["Web UI: Sidebar, MemberDetailDrawer, RolesPermissionsPanel (Hardcodes OWNER/GUEST/COLLAB exclusions)"]

    MobCtx --> MobCap["Mobile: access/capabilities.ts (230/230 permission keys verified in sync!)"]
    MobCap --> MobNav["Mobile: TenantNavigator + openTarget + Offline OutboxQueue (No Custom Roles, No Client Portal, No Billing UI [HIER-023])"]
```

---

## 2. Web vs Mobile Parity Matrix

| Feature / Surface | Backend Enforcement | Web (`web-frontend/`) | Mobile (`mobile-frontend/`) | Parity & Consistency Verdict |
|---|---|---|---|---|
| **Auth, OTP, MFA, Sessions** | Full JWT + Session + SignInPolicy | Login, Verify OTP, MFA, Account Security | SessionManager, RefreshCoordinator, BiometricLock, Devices | **Aligned** |
| **Workspace Context & Switch** | `/me/context`, `/me/context/switch-workspace` | `WorkspaceContext.tsx` (aborts stale epoch requests, listens to `atmp:permissions-changed`) | `WorkspaceContextStore` (serialized writes, epoch abort, reconciles lost switch via `/me/context`) | **Aligned** (Mobile implementation is exemplary; both affected by `HIER-008` Org Owner hidden workspace) |
| **Permission Key Catalog (`230` keys)** | `permissions.constant.ts` | Server `activePermissions` + `activePermissionMatrix` | `permissionKeys.generated.ts` + `check:permissions-drift` (**230/230 exact match verified!**) | **Aligned** |
| **Route / Screen Access Gating** | Service `assertPermission()` | `route-access.ts` (`ROUTE_PERMISSIONS` covers **15 prefixes**, omits `/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks`, `/attendance`, `/leave`, `/settings/notifications`) | `TenantNavigator.tsx` + `capabilities.ts` (all tabs & actions derived from `CAPABILITIES`) | **Mobile stronger on screen gating (`HIER-024`)** |
| **Org Chart & Hierarchy Editing** | `HierarchyService`, `DepartmentsService` | Full visual Org Chart + Department modals + Person hierarchy save | `OrgChartScreen.tsx` (Tree + List views) + `PersonAdminPanel` + `StructureAdminPanels` | **Aligned** |
| **Custom Roles & Team Access** | `RolesService`, `TeamAccessService` | `RolesPermissionsPanel` + `TeamAccessPanel` | **MISSING** (`HIER-023`: Mobile has role picker for assigning roles, no Role Matrix editor or TeamAccess toggle UI) | **Web Only (`HIER-023`)** |
| **Task Creation, Views & Detail** | `TasksService`, `TaskUnifiedService`, `TaskCompletionEngineService` | All views (Table, Kanban, Calendar), Unified Modal, Bulk ops, Custom fields, Location, Proofs, Recurrence | TasksHome, TaskDetail, Checklists, Templates, Saved Views, Offline outbox (simple patch/comment/checklist) | **Good parity** (inherits backend `HIER-001` & `HIER-010`) |
| **AI Task Creator (Text + Voice)** | `AiTaskCreatorService` | `AiTaskCreatorDialog`, `VoiceCapture` | `AiTaskCreatorScreen`, `AiAssistantScreen` | **Aligned** |
| **Approvals & Delegations** | `ApprovalsModule` v2 | `ApprovalCenter`, `WorkflowCanvas`, `RuleEditor`, `RuleSimulator`, `DelegationsPanel` | `ApprovalsInboxScreen`, `ApprovalDetailScreen` (offline approval decision queue; **NO Workflow Canvas / Rule Editor / Delegations management UI**) | **Partial (`HIER-023`)** |
| **Ideas & Conversion** | `IdeasModule` | `IdeaBoard`, `IdeaDrawer`, `StageManagerDialog`, `PromoteIdea` | `IdeasHomeScreen`, `IdeaDetailScreen`, `IdeaConvertScreen` | **Aligned** |
| **Client Portal & Clients Admin** | `ClientsModule`, `ClientPortalModule` | `/clients` + `/client-portal` | **MISSING** (`HIER-023`: Mobile marks `isExternalClientOnly` → `no-workspace` empty surface) | **Web Only (`HIER-023`)** |
| **HR, Attendance, Leave** | `HrModule` | `/attendance/*`, `/leave` (employees, devices, corrections, settings, reports) | `AttendanceHome`, `TeamAttendance`, `AttendanceHistory`, `LeaveApply`, `LeaveApprovals`, `MyLeave` | **Good core parity** (Web adds devices/corrections/settings) |
| **Notifications & Deep Links** | `NotificationsModule` | `NotificationsPopover`, `/notifications`, `/settings/notifications` | `InboxScreen`, `NotificationSettingsScreen`, `openTarget.ts` + `consumePendingTarget` | **Aligned** (Mobile `consumePendingTarget` verifies `workspaceId` match before opening!) |
| **Real-Time Socket.IO** | `RealtimeGateway` | `RealtimeProvider.tsx` (`atmp:permissions-changed`) | `RealtimeClient` (joins `workspace:{id}`, `task:{id}`, `project:{id}`, `department:{id}`; deduplicates LRU 500) | **Aligned** (both affected by backend `HIER-013` cross-workspace room eviction) |
| **Billing / Platform Super Admin** | `SaasModule`, `PlatformController` | `/billing`, `/super-admin/*` | **MISSING** (`HIER-023`: Admin/Billing not on mobile by design) | **Web Only** |

---

## 3. Hardcoded Role Checks & Build/Type Drift (`HIER-023`, `HIER-024`, `HIER-030`)

1. **Web `route-access.ts` Missing Prefixes (`HIER-024`)**: Direct navigation to `/approvals`, `/ideas`, `/clients`, `/checklists`, `/tasks`, `/attendance`, `/leave`, `/settings/notifications`, or `/super-admin` is not gated by `ROUTE_PERMISSIONS`, relying on page-level checks or API 403s instead of preventing unauthorized mount (`RouteAccessGate`).
2. **Client Role String Hardcoding**:
   - Web (`InviteMemberModal`, `CreateAccountForm`, `MemberDetailDrawer`, `RolesPermissionsPanel`, `TeamAccessPanel`) and Mobile (`AddPeopleScreen`, `PersonAdminPanel`, `InviteCreateScreen`, `PeopleTab`) filter `'OWNER'`, `'ADMIN'`, `'GUEST'`, `'PROJECT_COLLABORATOR'`, `'EXTERNAL_CLIENT'` via literal string checks instead of metadata flags returned by the API (`isAssignable`, `isRestricted`, `isSystemOwner`).
3. **Mobile TypeScript Drift (`HIER-030`)**:
   - `web-frontend`: `tsc --noEmit` → **0 errors**.
   - `backend`: `tsc --noEmit` → **0 errors**.
   - `mobile-frontend`: `tsc --noEmit` → **FAIL (6 errors across 4 test files)**:
     - `tests/unit/part8/ai.test.ts:74`: stale `endType` property on `DraftRecurrenceSchema` fixture.
     - `tests/unit/part8/approvals.test.ts:50`: missing required `submissions` property on `ApprovalDetails` test mock.
     - `tests/unit/part8/infrastructure.test.ts:132,138,144`: stale `fileName` property on `Pick<RecordedAudioPayload, ...>`.
     - `tests/unit/tasks/idempotency.test.ts:38`: `key[19]` possibly `undefined` strict index check.

<!-- ==================== END FILE: 11_WEB_MOBILE_PARITY_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 12_REALTIME_AUTOMATION_AUDIT.md ==================== -->

# 12 — Real-Time, Outbox, Automations & Workers Audit

## 1. Real-Time Socket.IO Gateway & Subscription Security (`HIER-013`)

### 1.1 Strengths (`RealtimeGateway` & `SubscriptionService`)
- `RealtimeGateway.handleConnection` (`realtime.gateway.ts:69-133`): Verifies JWT signature AND live PostgreSQL `Session` row (`!session.revokedAt && expiresAt > now && user.status === 'ACTIVE'`), auto-joining only `user:{userId}`.
- `handleSubscribe` (`143-174`): Re-validates active `Session` and workspace `SignInPolicy` on every `subscribe` message, delegating channel authorization to `SubscriptionService.authorizeSubscription`.
- `routeDomainEvent` (`265-335`): Suppresses broad `workspace:{id}` broadcasts when `visibility` is `PRIVATE`, `RESTRICTED`, or `INTERNAL_ONLY`, sends `invalidationOnly: true` envelopes to workspace rooms, and scopes `permissions.changed` directly to `user:{targetUserId}` so one user's permission change doesn't force unrelated users to reload.

### 1.2 Real-Time Security & Functional Bugs (`HIER-013`)
1. **Non-Project Task & Department Channel Bypass (`SubscriptionService.verifyTaskAccess` & `verifyDepartmentAccess`)**:
   - `subscription.service.ts:180-207`: If `task.projectId` is present, calls `projectAccess.assertProjectAction('view')`. If `task.projectId` is `null` (any Inbox/personal/department task), `verifyTaskAccess` **only calls `verifyWorkspaceMembership()`**, skipping `PermissionKey.TASK_READ` and `getEffectiveScope(TASK_READ)`! Any workspace member (including a `GUEST` or `OWN`-scoped employee) can subscribe to `task:{anyNonProjectTaskId}` and receive live task updates, viewer lists, typing indicators, and comment events.
   - `subscription.service.ts:209-224`: `verifyDepartmentAccess` similarly checks only `verifyWorkspaceMembership()` — skipping `DEPARTMENT_VIEW` and department scope.
2. **Cross-Workspace Over-Eviction (`RealtimeGateway.revokeUserWorkspaceSubscriptions`)**:
   - `realtime.gateway.ts:348-372`: When a user is suspended/removed from `workspaceId` B, the loop iterates over all rooms on the user's sockets and forces `sock.leave(room)` for **every `project:*`, `task:*`, and `department:*` room** (`room.startsWith('project:') || room.startsWith('task:') || room.startsWith('department:')`) — ejecting the user from active project/task subscriptions in **unrelated Workspace A** because room names do not carry `workspaceId`!
3. **Missing Room Revocation Triggers**:
   - `routeDomainEvent:321-334` only calls `revokeUserWorkspaceSubscriptions` on 4 `permissions.changed` reasons (`MEMBERSHIP_REVOKED`, `MEMBERSHIP_SUSPENDED`, `ROLE_REVOKED`, `GUEST_EXPIRED`).
   - Removing a user from a **`PRIVATE` project** (`project.member.removed`), revoking a specific role permission (`ROLE_UPDATED` without full `ROLE_REVOKED`), or changing a user's department/reporting manager does NOT eject active `project:{id}` or `task:{id}` socket room memberships!

---

## 2. Outbox & Background Workers Audit

| Worker / Poller | Interval & Mechanism | Scope / Reliability Behavior | Issues Observed |
|---|---|---|---|
| **`OutboxService` (`outbox.service.ts`)** | Polls every `1000ms` (`PENDING`/`FAILED`, `attempts < 5`, `DEAD_LETTER`); LRU 1,000 dedup | Inside `prismaTx`: persists `PENDING` cleanly with DB commit. **Outside `prismaTx`**: immediately sets `status = 'PUBLISHED'` and fires `dispatchToHandlers()` asynchronously! | **`HIER-022`**: Non-transactional `recordEvent` calls are never retried on failure/crash (`PUBLISHED` before handler completes). |
| **`ApprovalWorkerService` (`approval-worker.service.ts`)** | `10s` tick deadlines/retries; `30s` sweep for expired delegations, inactive/suspended seats (`repairSeat`), & deleted tasks | Self-heals invalid seats via PostgreSQL query checking `user`, `workspaceMembership`, `employee`, and `approvalDelegation`. | Solid! Runs v1 legacy adoption on bootstrap (`HIER-029`). |
| **`NotificationDeliveryService` & `Escalation`** | `5s` worker tick (`claimed` locking, retries, failover routing, schedule execution) | Respects quiet hours, digest batching, auto-cancellation on `task.completed` / `approval.*`. | Relies on upstream `NotificationEngineService` (`HIER-006` eventKey mismatch bug). |
| **`TasksService` Recurrence Scheduler** | `60s` tick (`processDueRecurrences`, `processingRecurrenceRules` set) | Creates next occurrence copying departments/watchers & resolving config. | Good idempotent lock set in single instance; multi-instance needs DB lock if scaled horizontally. |
| **`ReportWorkerService` & `ReportsService`** | Async queue / `60s` scheduled report poll | Report Center validates `ReportScopeService` actor at generation & download time. | Solid. |

---

## 3. Automations Engine Security Audit (`HIER-015`)

Inspection of `backend/src/modules/automations/services/automations.service.ts` (`630-750`) exposes serious permission and tenant-isolation bypasses inside `executeAction`:

1. **`ASSIGN_USER` Bypasses All Validation (`691-732`)**:
   - Performs direct `this.prisma.taskAssignment.upsert({ ... })` without calling `TasksService.validateActiveInternalAssignees()` or `ProjectAccessService.validateAssigneesForProject()`. An automation rule can assign **suspended users, removed members, `CLIENT_EXTERNAL` accounts, or users forbidden by a project's `PROJECT_MEMBERS_ONLY` / `SELECTED_DEPARTMENTS_ONLY` policy**.
2. **Global Cross-Workspace `ROUND_ROBIN` Count (`702-707`)**:
   - ```ts
     count: await this.prisma.taskAssignment.count({ where: { userId: m.userId } })
     ```
     Counts `taskAssignment` rows **across ALL workspaces** (and includes deleted, archived, and completed tasks!), skewing load balancing using data from unrelated tenants/organizations (`HIER-015`).
3. **Stale Rule-Creator Authority (`642, 652, 716, 749`)**:
   - All actions attribute `actorId = rule.createdById` without verifying whether `rule.createdById` is still an active member of `rule.workspaceId` or still holds permission for the target project (`PRIVATE`/`RESTRICTED`).
4. **Silent Failure Visibility**:
   - Failed automation actions record `AutomationActionExecution.status = 'FAILED'` and `AutomationExecution.status = 'FAILED'`, yet **dispatch zero notifications** to admins or rule creators (`06_NOTIFICATION_RECIPIENT_MATRIX.md` gap).

<!-- ==================== END FILE: 12_REALTIME_AUTOMATION_AUDIT.md ==================== -->

---

<!-- ==================== BEGIN FILE: 13_TEST_RESULTS.md ==================== -->

# 13 — Verified Test Suite Execution & 30-Case Hierarchy/RBAC Audit Matrix

## 1. Executed Test & Build Verification (Actual Tool Runs)

| Check / Suite | Command Executed | Environment / Scope | Exact Observed Result |
|---|---|---|---|
| **Backend Unit Tests** | `npm run test:unit -- --silent` (`backend/`) | Jest with mocked Prisma / `DevFallbackStore` (`POSTGRES_DOWN_OR_UNREACHABLE`) | **PASS: 43/43 suites, 426/426 tests passed** (`190.575s`) |
| **Backend Integration Tests** | `npm run test:integration -- --silent` (`backend/`) | Jest integration specs (mocked/in-process services) | **PASS: 7/7 suites, 33/33 tests passed** (`30.464s`) |
| **Backend Cross-Tenant E2E** | `npx jest --config ./test/jest-e2e.json test/e2e/cross-tenant-security.e2e-spec.ts --silent` | NestJS HTTP app (`supertest`) w/ in-memory mocked Prisma/Redis | **PASS: 1/1 suite, 11/11 tests passed** (`9.612s`) |
| **Backend Postgres E2E Suites** | *(Not run — DB offline)* | `team-access.e2e-spec.ts`, `tasks-postgres.e2e-spec.ts`, `task-location-postgres.e2e-spec.ts`, remaining 24 E2E files | **NOT VERIFIED (`POSTGRES_DOWN_OR_UNREACHABLE`)** |
| **Backend TypeScript Check** | `npm run typecheck` (`tsc --noEmit` in `backend/`) | Full backend codebase | **PASS (0 errors)** |
| **Web Frontend Unit Tests** | `npm test` (`node --experimental-strip-types --test tests/**/*.test.ts` in `web-frontend/`) | Node native test runner across web helpers/RBAC/UI logic | **PASS: 31/31 suites, 160/160 tests passed** (`1.306s`) |
| **Web Frontend TypeScript** | `npm run typecheck` (`tsc --noEmit` in `web-frontend/`) | Full web codebase | **PASS (0 errors)** |
| **Mobile Jest Test Suite** | `npm test -- --silent` (`mobile-frontend/`) | 51 unit/device/scopedApi suites ran; 12 live HTTP integration suites skipped | **PASS (with skips): 51 passed, 12 skipped / 63 total; 992 passed, 72 skipped / 1,064 tests** (`2.864s`) |
| **Mobile Permission Drift Check** | `npm run check:permissions-drift` (`mobile-frontend/`) | Compares `permissionKeys.generated.ts` vs backend `permissions.constant.ts` | **PASS: `OK: 230 permission keys match the backend registry.`** |
| **Mobile TypeScript Check** | `npm run typecheck` (`tsc --noEmit` in `mobile-frontend/`) | Full mobile src + tests | **FAIL (6 errors in 4 test files)**: `ai.test.ts:74`, `approvals.test.ts:50`, `infrastructure.test.ts:132,138,144`, `idempotency.test.ts:38` (`HIER-030`) |

---

## 2. 30-Case Organizational Hierarchy, RBAC & Integrity Test Plan Evaluation

Status assignments combine **verified existing test runs** + **static code inspection** against exact lines read in this audit. Any scenario requiring a live PostgreSQL runtime not covered by unit/E2E tests is explicitly flagged `NOT VERIFIED` (with static code finding noted where a bug is confirmed in source).

| # | Audit Scenario | Evaluation Status | Basis & Code / Test Evidence |
|---:|---|---|---|
| **1** | Platform Super Admin separation from workspace tenants | **PASS** | `PlatformAdminGuard` (`platform-admin.guard.ts`) + `SupportService` (`support.service.ts`) strictly separate `PlatformAdmin` from `WorkspaceMembership`; `PERSONAL` workspaces rejected. Live E2E DB: `NOT VERIFIED`. |
| **2** | Cross-organization / cross-workspace tenant isolation (HTTP negative tests) | **PASS** | `test/e2e/cross-tenant-security.e2e-spec.ts` **11/11 PASS**; gap remains on `WorkspacesController.getModuleDisableImpact` (`HIER-004`). |
| **3** | Organization Owner access to workspaces within owned Org | **PARTIAL / FAIL** | `AuthorizationService.can():567` grants Org Owner `OWNER_ONLY_PERMISSIONS` across org workspaces (`HIER-008`), while `UserContextService` & `ProjectAccessService` omit Org Owner without `WorkspaceMembership`. |
| **4** | Multi-workspace user holds independent roles per workspace | **PASS** | Verified in `test/unit/multi-workspace-rbac-hr.spec.ts` + `WorkspaceMembership` unique `(workspaceId, userId)` + `AuthorizationService`. |
| **5** | Explicit `DENY` user permission override beats Role `ALLOW` | **PASS** | Verified in `test/unit/authorization.service.spec.ts` & `multi-workspace-rbac-hr.spec.ts`. |
| **6** | Delegation ceiling prevents lower admin from granting higher role/perms | **PASS** | Verified in `RolesService`, `InvitationsService`, `WorkspacesService.updateMemberRole`, & `multi-workspace-rbac-hr.spec.ts`. |
| **7** | `Organization -> Workspace -> Department -> Team -> Employee` chain | **FAIL (`HIER-009`)** | `Team` is org-scoped and orphaned from Workspaces, Departments, Employees, Tasks, & RBAC `TEAM` scope. |
| **8** | Multi-tier reporting hierarchy: Manager resolves **indirect** subordinates (2+ hops) | **FAIL (`HIER-005`)** | `EmployeesService.getVisibleUserIdsForScope:58-81` & `ReportScopeService.structure:221-224` check only 1-hop `reportingManagerId: actorId`. |
| **9** | Self-reporting prevention (`reportingManagerId = self`) | **PASS (Primary)** | Blocked in `HierarchyService.savePerson` & `EmployeesService.updateEmployee`; secondary/team-lead edge check relies on `HIER-011` fix. |
| **10** | Circular reporting loop prevention across primary, secondary & team-lead | **FAIL (`HIER-011`)** | `HierarchyService.savePerson` skips cycle checks on `secondaryManagerId` and `teamLeadId`; `EmployeesService.createOrLinkEmployee` skips cycle check. |
| **11** | Cross-workspace parent department prevention on reparenting | **FAIL (`HIER-019`)** | `DepartmentsService.updateDepartment:591-593` omits `workspaceId` and `deletedAt: null` checks on `parentDepartmentId`. |
| **12** | Department depth > 5 & hierarchy chain > 10 behavior | **FAIL (`HIER-019`)** | Hardcoded `depth > 5` (`DepartmentsService:58`) and `chain.length < 10` (`HierarchyService:150`). |
| **13** | Org suspension/removal revokes org workspace access & Socket rooms | **FAIL (`HIER-007`)** | `OrganizationsService.suspendMember:462` & `removeMember:530` do NOT suspend/remove `WorkspaceMembership` or invalidate RBAC cache. |
| **14** | Member removal cleans reporting lines & role assignments | **FAIL (`HIER-007`)** | `WorkspacesService.removeMember` leaves subordinate `reportingManagerId`, `DepartmentRoleAssignment`, and `ProjectRoleAssignment` dangling. |
| **15** | `queryTasks()` enforces `OWN`/`ASSIGNED`/`DEPT`/`PROJ` scope + facet counts | **PASS (Dept=`TEAM`)** | Verified in `tasks.service.ts:6316-6351` & `test/unit/tasks.service.spec.ts`; `TEAM` treats dept identically to `DEPARTMENT`. |
| **16** | Direct `getTask()`, `getTaskActivity()`, `getTaskComments()` enforce `TASK_READ` scope | **FAIL (`HIER-001`)** | `getTask:2007`, `getTaskComments:7148`, `getTaskAttachments:7446`, `getTaskActivity:6117` skip `getEffectiveScope(TASK_READ)`; `getTaskActivity` skips `projectAccess`. |
| **17** | Subtask creation enforces parent `PRIVATE` project access & assignee policy | **FAIL (`HIER-010`)** | `TasksService.createSubtask:4164-4230` skips `projectAccess.assertProjectAction`, `validateActiveInternalAssignees`, & `validateAssigneesForProject`. |
| **18** | Unauthorized employee cannot assign non-project tasks to peers/managers via `createTask` | **FAIL (`HIER-010`)** | `TasksService.createTask:651` checks `TASK_CREATE` only, never `TASK_ASSIGN` when `assigneeIds` are provided. |
| **19** | AI-created & Voice-created & MCP-created tasks match manual RBAC policies | **PASS (Match)** | `AiTaskCreatorService` & `McpServerService` delegate to `TaskUnifiedService.createUnifiedTasks`; verified by `ai-task-drafting.spec.ts`, `unified-add-task.spec.ts`, `integrations-hub.spec.ts`. |
| **20** | Automation task assignments obey workspace boundary & assignee policies | **FAIL (`HIER-015`)** | `AutomationsService:691-732` bypasses assignee & project validation and queries global cross-workspace `ROUND_ROBIN` counts. |
| **21** | `PRIVATE` project hidden from Workspace Admin unless explicit member/owner | **PASS (API)** / **PARTIAL (`HIER-014`)** | `ProjectAccessService` blocks `ADMIN` on `PRIVATE` projects (`test/unit/advanced-projects.spec.ts`); `evaluateBatchPermissions` fails for guests, and `NotificationRecipientService:345` leaks to `ADMIN` `memberType`. |
| **22** | Activity Feed & Checklists Review Queue hide `PRIVATE` projects & restricted tasks | **FAIL (`HIER-001`, `HIER-002`)** | `ActivityFeedService.getWorkspaceActivity` & `ChecklistsService.listReviewQueue` omit `ProjectAccessService` & `readScope` filtering. |
| **23** | HR Document download & Attendance approval enforce reporting/department scope | **FAIL (`HIER-003`)** | `EmployeesService.listEmployeeDocuments`/`downloadEmployeeDocument` & `AttendanceService.approveAttendance` omit `getVisibleUserIdsForScope()`. |
| **24** | Unscoped `/files/assets/:assetId/download` blocks task/HR files from unauthorized members | **FAIL (`HIER-004`)** | `FilesController.assertCanReadAsset` checks `WORKSPACE_READ` only for `TASK_ATTACHMENT` / `EMPLOYEE_DOCUMENT` / `PROJECT_FILE`. |
| **25** | Approval Engine blocks performer self-approval & self-override | **PASS** | Verified in `ApproverResolverService:274`, `ApprovalEngineService:859,1206`, and `test/unit/approval-engine.spec.ts`. |
| **26** | Temporary delegation prevents circular loops & expires automatically | **PASS** | Verified in `ApprovalsService.createDelegation:800-809`, `ApprovalWorkerService.tick:54`, & `approval-engine.spec.ts`. |
| **27** | Notification recipients resolve accurately for `task.status.changed`, `comment.created`, `project.member.added` | **FAIL (`HIER-006`)** | 13+ dot-vs-underscore `eventKey` mismatches drop `NotificationRegistryService` descriptors and default recipients. |
| **28** | Removed/expired users stop receiving future notifications & Socket.IO room events | **PARTIAL (`HIER-013`)** | `NotificationRecipientService:328-331` filters inactive/expired users; `RealtimeGateway.revokeUserWorkspaceSubscriptions` over-evicts other workspaces' rooms and ignores `project.member.removed`. |
| **29** | External clients isolated to shared tasks/comments/approvals in enabled projects | **PASS** | `ClientPortalService` + `ReportScopeService.clientActor` + `project-clients-portal.spec.ts` PASS. |
| **30** | Live PostgreSQL E2E multi-user HTTP suite (with real constraints & triggers) | **NOT VERIFIED** | PostgreSQL offline in audit environment (`POSTGRES_DOWN_OR_UNREACHABLE`); DB-backed E2E specs (`team-access.e2e-spec.ts`, `tasks-postgres.e2e-spec.ts`) unexecuted. |

<!-- ==================== END FILE: 13_TEST_RESULTS.md ==================== -->

---

<!-- ==================== BEGIN FILE: 14_RECOMMENDED_ARCHITECTURE.md ==================== -->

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

<!-- ==================== END FILE: 14_RECOMMENDED_ARCHITECTURE.md ==================== -->

---

<!-- ==================== BEGIN FILE: 15_IMPLEMENTATION_ROADMAP.md ==================== -->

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

<!-- ==================== END FILE: 15_IMPLEMENTATION_ROADMAP.md ==================== -->

---

