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
