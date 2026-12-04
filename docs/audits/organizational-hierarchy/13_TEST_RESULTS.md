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
