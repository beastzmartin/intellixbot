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
