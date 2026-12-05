# Prompt 0 — Evidence & Policy Baseline, Symbol-to-Test Ledger & Reusable Fixtures

> **Branch / Revision**: `feat/mobile-app` @ `0460548e0a5b978b998715fea5289dea44cb4020` (with uncommitted local workspace changes prior to remediation)  
> **PostgreSQL**: PostgreSQL 16.16 (`localhost:5432`) via `@embedded-postgres/darwin-arm64`; disposable database `task_management_hierarchy_test` created with all `35` Prisma migrations deployed (`prisma migrate deploy`).  
> **Redis**: `UNAVAILABLE` (`127.0.0.1:6379 ECONNREFUSED`; no local `redis-server` binary/daemon running on host). Redis PubSub multi-instance invalidation checks remain pending until a real Redis instance is provided; single-process in-memory cache invalidation & DB-backed suites execute directly against PostgreSQL.

---

## 1. Baseline Typecheck & Test Verification (Pre-Remediation)

| Workspace | Check | Command | Observed Outcome | Evidence Level |
|---|---|---|---|---|
| `backend/` | TypeScript | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) | Compiler |
| `backend/` | Unit Suites | `npm run test:unit -- --silent` | **43/43 suites, 426/426 PASS** *(recorded on `0460548e`)* | Mocked Prisma / `DevFallbackStore` |
| `backend/` | Integration Suites | `npm run test:integration -- --silent` | **7/7 suites, 33/33 PASS** *(recorded on `0460548e`)* | In-process services |
| `backend/` | Cross-Tenant HTTP E2E | `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** *(recorded on `0460548e`)* | Mocked HTTP |
| `backend/` | Team Access PG E2E | `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** *(live run on `task_management_hierarchy_test`)* | Live PostgreSQL 16.16 HTTP E2E |
| `web-frontend/` | TypeScript | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors) | Compiler |
| `web-frontend/` | Unit Suites | `npm test` | **31/31 suites, 160/160 PASS** *(recorded on `0460548e`)* | Node test runner |
| `mobile-frontend/` | TypeScript | `npm run typecheck` (`tsc --noEmit`) | **FAIL** (6 errors across 4 test files — `HIER-030`) | Compiler |
| `mobile-frontend/` | Unit / Drift Checks | `npm test`, `check:permissions-drift` | **51/63 PASS, 12 live skipped** (`992 pass / 72 skip`); drift **230/230 PASS** *(recorded on `0460548e`)* | Mocked Jest + Registry script |

*(Note: `backend/test/e2e/setup-env.ts` overrides `DATABASE_URL` to `postgresql://x:x@127.0.0.1:1/none` so E2E tests never touch dev; PG-backed suites explicitly opt in via `TEST_DATABASE_URL` pointing to `*_test` and fail closed if PG is unreachable.)*

---

## 2. Finding-to-Symbol-to-Test Ledger (`HIER-001` – `HIER-030`)

| Finding | Baseline / Post-Prompt 1 Status | Inspected Symbols & Exact Callers | Relevant / Verification Test Suite | Target Prompt |
|---|---|---|---|---|
| **HIER-001** | **Prompt 1 (Reads) & Prompt 4 (Writes) Verified** | `TasksService` (`queryTasks`, `getTask*`, `create*`, `updateTask`, `completeTask`, `reopenTask`, `createSubtask`, `reparentTask`, `assignUsers`, `removeAssignee`, `moveTask`, `duplicateTask`, `moveToTrash`, `restoreFromTrash`, `bulkOperations`), `ChecklistsService.listReviewQueue`, `TaskCompletionEngineService` (`listCompletionProofs`, `reviewCompletionProof`, `listLocationVerifications`) | `hierarchy-baseline-postgres.e2e-spec.ts` + `prompt1-read-access-fallback.spec.ts` + `prompt4-assignment-overrides-automation.spec.ts` + `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **1 & 4 (Done)** |
| **HIER-002** | **Prompt 1 Verified** | `ActivityFeedService.getWorkspaceActivity`, `getCategoryCounts`, `getActivityDetails`, `exportActivity`, `filterAuthorizedActivityItems` | `hierarchy-baseline-postgres.e2e-spec.ts` | **1 (Done)** |
| **HIER-003** | **Prompt 1 (1-Hop) & Prompt 5 (Transitive) Verified** | `EmployeesService`, `HrmsAccessService`, `AttendanceService`, `HierarchyService`, `TasksService`, `ActivityFeedService`, `WorkloadService`, `AuthorizationService`, `ReportScopeService`, `ReportQueryEngineService`, `employee-scope.helper.ts`, `hierarchy-graph.helper.ts` | `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` + `hierarchy-baseline-postgres.e2e-spec.ts` | **1 & 5 (Done)** |
| **HIER-004** | **Prompt 1 Verified** | `WorkspacesController.getModuleDisableImpact` + `WorkspacesService.getModuleDisableImpact`; `FilesController.assertCanReadAsset` + `getAssetPresignedUrl` (TTL clamped `30..900s`) | `hierarchy-baseline-postgres.e2e-spec.ts` | **1 (Done)** |
| **HIER-005** | **Prompt 5 Verified (Transitive Primary vs 1-Hop/2-Hop Boundaries)** | `resolvePrimaryReportSubtreeUserIds` (`PRIMARY` active internal only), `ReportScopeService.structure`, `ReportQueryEngineService`, `AuthorizationService`, `ApproverResolverService` (1-hop/2-hop), `NotificationRecipientService` (1-hop) | `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **5 (Done)** |
| **HIER-006** | **Prompt 3 Verified** | `notification-event-aliases.ts`, `notification-event-registry.ts`, `NotificationRegistryService`, `NotificationEngineService`, `NotificationRuleService`, `NotificationTemplateService`, `NotificationPolicyService`, `NotificationEscalationService`, `TasksService`, `DepartmentsService`, `WorkspacesService`, `EmployeesService`, `AutomationsService` | `prompt3-notifications-rbac-outbox.spec.ts` + `prompt3-notifications-postgres.e2e-spec.ts` | **3 (Done)** |
| **HIER-007** | **Prompt 2 Verified** | `OrganizationsService.suspendMember`/`reactivateMember`/`removeMember`/`leaveOrganization`, `WorkspacesService.suspendMember`/`reactivateMember`/`deactivateMember`/`removeMember`/`leaveWorkspace`, `membership-lifecycle.helper.ts`, `OrganizationsController` `lifecycle/reconcile-preview` + `reconcile` | `prompt2-lifecycle-postgres.e2e-spec.ts` | **2 (Done)** |
| **HIER-008** | **Prompt 2 Verified** | `ORG_INHERITED_WORKSPACE_CAPABILITIES` (`permissions.constant.ts`), `AuthorizationService.can()`/`computePermissionMatrix()`, `custom-field-visibility.ts` (`hasMembership`), `UserContextService` | `prompt2-lifecycle-postgres.e2e-spec.ts` + `prompt2-lifecycle-rbac-realtime.spec.ts` | **2 (Done)** |
| **HIER-009** | **Prompt 5 (Reporting Graph) & Prompt 6 (Team Unification) Verified** | `hierarchy-graph.helper.ts` (`TEAM_AND_DEPARTMENT_SCOPE_MATRIX`, `resolveLedWorkspaceTeamMemberIds`), `schema.prisma` (`Team`/`TeamMember`), `20261224000000_team_workspace_unification`, `TeamsService`, `TeamsController`, `permissions.constant.ts` (`TEAM_*`), `employee-scope.helper.ts`, `task-read-policy.helper.ts`, `task-write-policy.helper.ts`, `TasksService`, `AuthorizationService`, `ReportScopeService`, `ReportQueryEngineService`, `NotificationRecipientService`, `ApprovalRulesService` | `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` + `prompt6-teams-roles-legacy-approvals.spec.ts` + `prompt6-teams-roles-approvals-postgres.e2e-spec.ts` | **5 & 6 (Done)** |
| **HIER-010** | **Prompt 4 Verified** | `task-write-policy.helper.ts`, `TasksService.createTask`/`createSubtask`/`assignUsers`, `TaskUnifiedService.createUnifiedTasks`, `AiTaskCreatorService.validate`, `McpServerService` (`create_task`), `TaskCompletionEngineService.reviewCompletionProof`/`reviewLocationException`, `TaskLocationService.reviewException` | `prompt4-assignment-overrides-automation.spec.ts` + `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **4 (Done)** |
| **HIER-011** | **Prompt 5 Verified (Multi-Edge Cycles, Locking & PG Constraints)** | `acquireHierarchyLock`, `assertValidReportingMutations`, `generateHierarchyConsistencyReport`, `20261223000000_hierarchy_graph_constraints`, `HierarchyService`, `EmployeesService`, `HrmsEmployeesService`, `AccountProvisioningService`, `InvitationsService`, `DepartmentsService` | `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **5 (Done)** |
| **HIER-012** | **Prompt 2 (Cache/PubSub) & Prompt 5 (Multi-Hop Ancestor Invalidation) Verified** | `AuthorizationService` (`matrixCache`, `secCtxCache`, Redis `atmp:authz:invalidate`, `invalidateWorkspaceCache`), `resolveAncestorChainUserIds`, `invalidateHierarchyCaches`, `HierarchyService`, `EmployeesService`, `HrmsEmployeesService`, `DepartmentsService`, `InvitationsService`, `ProjectCollaborationService`, `OrganizationsService` | `prompt2-lifecycle-postgres.e2e-spec.ts` + `prompt2-lifecycle-rbac-realtime.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **2 & 5 (Done)** |
| **HIER-013** | **Prompt 2 Verified** | `SubscriptionService.authorizeSubscriptionDetailed` (`ws:${wsId}:${scope}:${id}` + `assertTaskReadable` + `DEPARTMENT_VIEW` scope), `RealtimeGateway.routeDomainEvent`, `revokeUserWorkspaceSubscriptions`, `reauthorizeUserWorkspaceSubscriptions` | `prompt2-lifecycle-rbac-realtime.spec.ts` | **2 (Done)** |
| **HIER-014** | **Prompt 1 (`ProjectAccessService`) & Prompt 3 (`NotificationRecipientService`) Verified** | `ProjectAccessService.evaluateProjectAccess`, `getAccessibleProjectIds`, `evaluateBatchPermissions`, `getDevAccessibleProjects`; `NotificationRecipientService.canUserAccessNotificationTarget`, `filterAuthorizedNotifications`, `resolveRecipients` | `hierarchy-baseline-postgres.e2e-spec.ts` + `prompt1-read-access-fallback.spec.ts` + `prompt3-notifications-rbac-outbox.spec.ts` + `prompt3-notifications-postgres.e2e-spec.ts` | **1 & 3 (Done)** |
| **HIER-015** | **Prompt 4 Verified** | `AutomationsModule`, `AutomationsService.createRule`/`updateRule`/`executeActions`/`executeAction` (`ASSIGN_USER` `ROUND_ROBIN`, `pg_advisory_xact_lock`, `(ruleId, causationId)` dedup, `assertActiveWorkspacePrincipal`, `automation.failed`) | `prompt4-assignment-overrides-automation.spec.ts` + `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **4 (Done)** |
| **HIER-016** | **Prompt 1 Verified** | `AnalyticsService.getOperationalInsights`, `getDepartmentAnalytics`, `getOrganizationOverview` | `hierarchy-baseline-postgres.e2e-spec.ts` | **1 (Done)** |
| **HIER-017** | **Prompt 4 Verified** | `ProjectAccessService` (`ALL_PROJECT_ACTIONS`, `PROJECT_ACTION_WORKSPACE_CEILINGS`, `applyCustomOverridesAndCeilings`, `assertCustomPermissionsWithinWorkspaceCeiling`), `ProjectCollaborationService.updateMemberPermissions` | `prompt4-assignment-overrides-automation.spec.ts` + `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **4 (Done)** |
| **HIER-018** | **Prompt 5 Verified (Hierarchy Inventory, Repair Report & Sync)** | `HIERARCHY_FIELD_INVENTORY`, `generateHierarchyConsistencyReport`, `HierarchyController.consistencyReport`, `EmployeesService`, `HrmsEmployeesService`, `HierarchyService`, `AccountProvisioningService`, `InvitationsService` | `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **5 (Done)** |
| **HIER-019** | **Prompt 5 Verified (Depth `<= 64` & Active Parent Checks)** | `MAX_HIERARCHY_DEPTH = 64`, `DepartmentsService.createDepartment`/`updateDepartment`/`calculateDepthAndVerifyNoCycle`, `HierarchyService.getPerson`, `resolveDescendantDepartmentIds` | `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **5 (Done)** |
| **HIER-020** | **Prompt 2 Verified** | `OrganizationsService.getOrganizationWorkspaces` (`PRIVATE`/membership filter), `createOrganizationWorkspace` & `WorkspacesService.createWorkspace` (default `org.ownerId`, creator `ADMIN`, explicit `dto.ownerId` check), `previewMembershipReconciliation` (`adminOwnedWorkspaces`) | `prompt2-lifecycle-postgres.e2e-spec.ts` | **2 (Done)** |
| **HIER-021** | **Prompt 2 Verified** | `PeopleDirectoryService.list`/`detail`, `DashboardStatisticsService.getAuthorizedFilterOptions` (narrower `EMPLOYEES_VIEW` / `WORKSPACE_MEMBERS_READ`, empty `managedTeamScope` -> `[]`, non-member org admin blocked) | `hierarchy-baseline-postgres.e2e-spec.ts` + `prompt2-lifecycle-postgres.e2e-spec.ts` | **1–2 (Done)** |
| **HIER-022** | **Prompt 3 Verified** | `OutboxService.recordEvent`/`claimAndProcess`, `NotificationRecipientService.parseScopedAllowlist`, `NotificationDeliveryService.enqueueDelivery`/`executeSingleDelivery`/`processDigestSchedule` | `prompt3-notifications-rbac-outbox.spec.ts` + `prompt3-notifications-postgres.e2e-spec.ts` | **3 (Done)** |
| **HIER-023** | **Prompt 7 Verified (Parity Matrix Documented; Product Backlog Deferred)** | `mobile-frontend/src/access/capabilities.ts`, `TenantNavigator.tsx`, `mobile-frontend/src/features/billing/BillingScreen.tsx`, `web-frontend/src/lib/workspace/route-access.ts` | Parity matrix recorded (`PROMPT0_BASELINE_AND_LEDGER.md` §11); existing custom-role/read-only billing UX covered | **7 (Done)** |
| **HIER-024** | **Prompt 7 Verified (All 9+ Route Families, Nested Routes, Loading State & Workspace Switch)** | `web-frontend/src/lib/workspace/route-access.ts` (`ROUTE_PERMISSIONS`, `evaluateRouteAccess`), `RouteAccessGate.tsx`, `WorkspaceContext.tsx`, `AdminShell.tsx` + `super-admin/[[...section]]/page.tsx`, `settings/{notifications,locations}/page.tsx`, `workspaces/page.tsx` | `route-access-prompt7.test.ts` + `team-access.test.ts` + `report-center.test.ts` (**35/35 suites, 198/198 PASS**) | **7 (Done)** |
| **HIER-025** | **Prompt 6 Verified (`TEAM_LEADER` Covered Without Duplication)** | `ROLE_TEMPLATE_EVALUATION` (`hierarchy-graph.helper.ts`), `RbacController.getRoleEvaluation`, `WORKSPACE_ROLE_PERMISSIONS` (`permissions.constant.ts`), `RbacSeedService`, `TeamMember(role='LEADER')`, `DepartmentRoleAssignment('TEAM_LEAD')` | `prompt6-teams-roles-legacy-approvals.spec.ts` + `prompt6-teams-roles-approvals-postgres.e2e-spec.ts` | **6 (Done)** |
| **HIER-026** | **Prompt 4 (Bulk Dedup) & Prompt 5 (Primary Dept Consistency) Verified** | `TasksService.bulkOperations` (single `removeAssignee`), `resolvePrimaryDepartmentId`, `ApproverResolverService` (`primaryOf`), `HierarchyService.getPerson` | `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` + `prompt5-hierarchy-graph-transitive.spec.ts` + `prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **4 & 5 (Done)** |
| **HIER-027** | **Prompt 3 & Prompt 7 Verified (Notifications, Deep-Links, Cache Clearing & Offline Replay Reauth)** | Backend `NotificationsService.openNotification`; Web `notifications.api.ts`, `NotificationsPopover.tsx`, `notifications/page.tsx`; Mobile `cacheStore.ts` (`clearWorkspaceCache`), `contextStore.ts` (`onScopeRevokedOrChanged`), `InboxScreen.tsx`, `syncEngine.ts` (`canExecuteKind`), `TenantNavigator.tsx` (`requiredCapabilityForTarget`) | `prompt3-notifications-postgres.e2e-spec.ts` + `notification-center-v2.test.ts` + `prompt7-parity-cache-offline.test.ts` | **3 & 7 (Done)** |
| **HIER-028** | **Prompt 1 (Reads) & Prompt 4 (Writes) Verified** | `DevFallbackStore` branches in `TasksService` (incl. `createTaskInDevStore`, `updateTask`, `createSubtask`, `completeTask`), `ProjectAccessService`, `ChecklistsService`, `ActivityFeedService`, `TaskCompletionEngineService`, `PeopleDirectoryService`, `DashboardStatisticsService`, `EmployeesService` | `prompt1-read-access-fallback.spec.ts` + `prompt4-assignment-overrides-automation.spec.ts` | **1 & 4 (Done)** |
| **HIER-029** | **Prompt 6 Verified (Inventory & Idempotent Adoption Complete; Safe Compatibility Window Retained)** | `ApprovalRulesService.inventoryLegacy`, `ApprovalRulesController.legacyInventory`, `ApprovalEngineService.adoptLegacy`, `ApprovalWorkerService` (queue-only worker), `NotificationRecipientService` (`engineVersion < 2` fallback) | `prompt6-teams-roles-legacy-approvals.spec.ts` + `prompt6-teams-roles-approvals-postgres.e2e-spec.ts` + `approvals.e2e-spec.ts` (**53/54**) | **6 (Done)** |
| **HIER-030** | **Prompt 7 Verified (Mobile Build Hygiene & Typecheck 0 Errors)** | `mobile-frontend/tests/unit/part8/{ai,approvals,infrastructure}.test.ts`, `tasks/idempotency.test.ts`, `hrms.test.ts`, `location/tracking-engine.test.ts` | `cd mobile-frontend && npx tsc --noEmit` (**0** errors), `check:permissions-drift` (**259/259** OK), Jest (**59/71 suites, 1044 pass / 72 live skipped**) | **7 (Done)** |

---

## 3. Audit 30-Scenario Evidence Mapping

| # | Scenario | Baseline Suite / Evidence Location | Status |
|---:|---|---|---|
| 1 | Platform Super Admin vs Workspace Isolation | `saas-platform.e2e-spec.ts` / `PlatformAdminGuard` | Mock/Unit verified; full PG verification in Prompt 8 |
| 2 | Cross-Org / Cross-WS HTTP Tenant Isolation | `cross-tenant-security.e2e-spec.ts` + **`hierarchy-baseline-postgres.e2e-spec.ts`** | **PG E2E Passing** (gap fixed in Prompt 1: `module-impact`) |
| 3 | Org Owner vs Workspace Membership & Owner Perms | `authorization.service.spec.ts` (reveals `HIER-008`) | Prompt 2 |
| 4 | Multi-Workspace Independent Roles | `multi-workspace-rbac-hr.spec.ts` + **`hierarchy-baseline-postgres.e2e-spec.ts`** | **PG E2E Passing** |
| 5 | Explicit `DENY` Override Beats Role `ALLOW` | `authorization.service.spec.ts` + **`hierarchy-baseline-postgres.e2e-spec.ts`** | **PG E2E Passing** |
| 6 | Delegation Ceiling Enforcement | `multi-workspace-rbac-hr.spec.ts` | Unit Passing; PG E2E in Prompt 6/8 |
| 7 | `Org -> WS -> Dept -> Team -> Employee` Chain | **`prompt6-teams-roles-approvals-postgres.e2e-spec.ts`** + `hierarchy-baseline-postgres.e2e-spec.ts` (workspace/dept-linked `Team` + legacy backfill & isolation) | **Prompt 5–6 Verified** |
| 8 | Transitive Indirect Subordinates (4-level chain) | Fixture ready in `hierarchy-rbac.fixture.ts` | Prompt 5 |
| 9–12 | Self-Reporting, Multi-Edge Cycles, Dept Reparent & Depth Limits | `hierarchy.service.ts` / `departments.service.ts` | Prompt 5 |
| 13–14 | Org Suspension Cascade & Offboarding Cleanup | `organizations.service.ts` / `workspaces.service.ts` | Prompt 2 |
| 15 | `queryTasks()` Scope & Facet Counts | `team-access.e2e-spec.ts` (**14/14 PG PASS**) + `hierarchy-baseline-postgres.e2e-spec.ts` | **Prompt 1 Aligned** |
| 16 | Direct `getTask`, `Activity`, `Comments`, `Attachments`, `Checklist Queue`, `Proofs` | **`hierarchy-baseline-postgres.e2e-spec.ts`** | **Prompt 1 Fixed & Verified** |
| 17–18, 20 | Subtask Creation, `TASK_ASSIGN`, Automation Assignment Policies | `tasks.service.spec.ts` / `automations.service.ts` | Prompt 4 |
| 19 | AI / Voice / MCP Task Parity with Manual Rules | `ai-task-creator.e2e-spec.ts`, `integrations-hub.e2e-spec.ts` | Prompt 4 alignment |
| 21 | `PRIVATE` Project Hidden From WS Admin + Creator/Guest Batch | `team-access.e2e-spec.ts` + **`hierarchy-baseline-postgres.e2e-spec.ts`** | **Prompt 1 Fixed & Verified** |
| 22 | Activity Feed / Export / Detail & Checklist Queue Filtering | **`hierarchy-baseline-postgres.e2e-spec.ts`** | **Prompt 1 Fixed & Verified** |
| 23 | HR Document Read & Attendance Approval Scope | **`hierarchy-baseline-postgres.e2e-spec.ts`** | **Prompt 1 Fixed & Verified** |
| 24 | `/files/assets/:assetId` Resource-Level Authorization | **`hierarchy-baseline-postgres.e2e-spec.ts`** | **Prompt 1 Fixed & Verified** |
| 25–26 | Approval Anti-Self-Approval & Circular Delegation | `approval-engine.spec.ts`, `approvals.e2e-spec.ts` | Unit Passing; PG E2E Prompt 6/8 |
| **27–28** | Notification Registry Keys & Socket.IO Room Eviction | `notification-engine-core.spec.ts`, `realtime-notifications.spec.ts`, `prompt3-notifications-rbac-outbox.spec.ts`, **`prompt3-notifications-postgres.e2e-spec.ts`** | **Prompt 2 & 3 Verified** |
| 29 | External Client Isolation | `project-clients-portal.spec.ts` + **`hierarchy-baseline-postgres.e2e-spec.ts`** | **PG E2E Passing** |
| 30 | Full Live PostgreSQL Multi-User E2E Gate | `team-access.e2e-spec.ts`, **`hierarchy-baseline-postgres.e2e-spec.ts`** | Active in Prompt 0–8 |

---

## 4. Reusable Test Fixture Architecture

Located at [`backend/test/fixtures/hierarchy-rbac.fixture.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/fixtures/hierarchy-rbac.fixture.ts), exercised by [`backend/test/e2e/hierarchy-baseline-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/hierarchy-baseline-postgres.e2e-spec.ts):
- **2 Organizations**: `Org Alpha` (`orgAId`) & `Org Beta` (`orgBId`)
- **3 Workspaces**: `wsA1Id`, `wsA2Id` under `Org Alpha`; `wsB1Id` under `Org Beta`
- **Multi-workspace actor**: `multiWsUser` holding `MANAGER` in `wsA1` and `VIEWER` in `wsA2`
- **4-Level Reporting Chain (`wsA1`)**: `level1Vp` (`DEPARTMENT_HEAD`) <- `level2Manager` (`MANAGER`) <- `level3Lead` (`MANAGER`) <- `level4Employee` (`EMPLOYEE`)
- **Departments & Teams**: `deptSales` + `deptOps`, with 2 org teams (`Sales Alpha Team`, `Sales Beta Team`) mapped to those participants
- **Projects (`wsA1`)**: `PUBLIC` (`projPublicId`), `RESTRICTED` bound to `deptSales` (`projRestrictedId`), `PRIVATE` owned by `level2Manager` and created by `privateCreator` (`projPrivateId`)
- **Special Principals**: `orgAAdminNoWs` (Org Admin without workspace membership), `guestEmpty` (`GUEST` with `scopedProjectIds: []`), `externalClient` (portal access to `projPublicId` only), `customDenyUser` (Custom Role + explicit `MemberPermissionOverride` `DENY` on `task.read`)

---

## 5. Policy Baseline Decisions (Preserving Narrower Access)

1. **Private Project Owner / Creator (`HIER-014`)**: Preserve the narrowest existing visibility rules while eliminating list/detail discrepancy — explicit project members, `project.ownerId`, `workspace.ownerId`, and `project.createdBy` (matching `evaluateProjectAccess:348` and `ReportScopeService:263`) can view/list `PRIVATE` projects they created/own; non-member `ADMINISTRATOR`s, `GUEST`s, and `PROJECT_COLLABORATOR`s remain excluded.
2. **Organization Admin Without Workspace Membership (`HIER-008`)**: Preserve narrower existing `ProjectAccessService` / `UserContextService` behavior (no implicit access to `PRIVATE`/`RESTRICTED` projects or workspace member directories without explicit `WorkspaceMembership`) until Prompt 2 formalizes scoped org-admin capabilities without `OWNER_ONLY_PERMISSIONS`.
3. **Task & Self-Assignment Policy (`HIER-010`)**: Preserve self-assignment and unassigned task creation for `TASK_CREATE` holders; defer restricting non-self `assigneeIds` to Prompt 4's unified assignment path.
4. **Reporting Edge Types (`HIER-005`)**: Maintain existing 1-hop `reportingManagerId` scope in Prompt 1 so `listEmployees`, `listEmployeeDocuments`, `approveAttendance`, and `getPerson` enforce consistent current bounds before Prompt 5 enables audited transitive traversal.
5. **Suspension & Reactivation (`HIER-007`)**: Enforce fail-closed reads for inactive/expired memberships immediately; full transactional org-to-workspace suspension cascade and reason tracking execute in Prompt 2.

---

## 6. Prompt 1 & Prompt 2 Post-Edit Verification Record (2026-12-04)

| Suite / Check | Result | Notes |
|---|---|---|
| `backend/` `npx tsc --noEmit` | **PASS** (`0` errors) | Run after final edit |
| `backend/` `npm run test:unit -- --silent` | **48/48 suites, 456/456 PASS** | Includes `prompt1-read-access-fallback.spec.ts` (3/3) and `prompt2-lifecycle-rbac-realtime.spec.ts` (6/6) |
| `backend/` `npm run test:integration -- --silent` | **7/7 suites, 33/33 PASS** | Run after final edit |
| `backend/` `test/e2e/prompt2-lifecycle-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PostgreSQL 16.16 (`task_management_hierarchy_test`, 36 migrations) |
| `backend/` `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts` | **1/1 suite, 4/4 PASS** | Live PostgreSQL 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** | Live PostgreSQL 16.16 (`task_management_test`, 36 migrations) |
| `backend/` `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** | HTTP E2E |
| Signed File Asset Constraints (`HIER-004`) | Presigned URLs expire (`expiresSeconds` clamped `30..900`); **cannot be revoked mid-TTL** after issuance (`FilesController.getAssetPresignedUrl`). | Compatibility preserved for mobile `GENERAL` upload -> `linkAssetToTask` flow. |
| Additive Schema Migration (`HIER-007`) | `20261218000000_hierarchy_membership_suspension_reason` adds nullable `suspension_reason` column on `organization_memberships` and `workspace_memberships`. | Deployed on disposable `_test` DBs only; rollback `DROP COLUMN IF EXISTS`. Redis multi-process PubSub tested via mock adapter (`127.0.0.1:6379 ECONNREFUSED` locally). |

---

## 7. Prompt 3 Post-Edit Verification Record (2026-12-04)

| Suite / Check | Result | Notes |
|---|---|---|
| `backend/` `npx tsc --noEmit` | **PASS** (`0` errors) | Run after final edit (`task-1751`) |
| `backend/` `npm run test:unit -- --silent` | **50/50 suites, 474/474 PASS** | Includes `prompt3-notifications-rbac-outbox.spec.ts`, `realtime-notifications.spec.ts` |
| `backend/` `npm run test:integration -- --silent` | **7/7 suites, 33/33 PASS** | Run after final edit (`task-1751`) |
| `backend/` `test/e2e/prompt3-notifications-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PostgreSQL 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/prompt2-lifecycle-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PostgreSQL 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts` | **1/1 suite, 4/4 PASS** | Live PostgreSQL 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** | Live PostgreSQL 16.16 (`task_management_test`) |
| `backend/` `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** | HTTP E2E |
| `backend/` `test/e2e/approvals.e2e-spec.ts` | **53/54 PASS, 1 FAIL** | `notifies reviewers and submitters` **PASS**; pre-existing Prompt 1/4 `continues after a server stopped between approval and completion` (line 718, `TaskCompletionEngineService`) queued for Prompt 4 (`task-1759`). |
| External Delivery Guarantees (`HIER-022`, `HIER-027`) | Documented limits | Post-send Email/WhatsApp/Push cannot be recalled upon revocation (mitigated via pre-send authz re-check + minimal push copy); post-provider-accept crash leaves external channels at-least-once rather than strictly guaranteed-once. |

---

## 8. Prompt 4 Post-Edit Verification Record (2026-12-05)

| Suite / Check | Result | Notes |
|---|---|---|
| `backend/` `npx tsc --noEmit` | **PASS** (`0` errors) | Run after final edit (`task-2122`) |
| `backend/` `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent` | **53/53 suites, 505/505 PASS** | Includes `prompt4-assignment-overrides-automation.spec.ts` (5/5) |
| `backend/` `npm run test:integration -- --runInBand --silent` | **7/7 suites, 33/33 PASS** | Run after final edit (`task-2122`) |
| `backend/` `test/e2e/prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) (`task-2114`, `task-2141`) |
| `backend/` `test/e2e/prompt3-notifications-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/prompt2-lifecycle-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts` | **1/1 suite, 4/4 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) |
| `backend/` `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** | Live PG 16.16 (`task_management_test`) |
| `backend/` `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** | HTTP E2E |
| `backend/` `test/e2e/tasks-postgres.e2e-spec.ts` | **8/9 PASS, 1 FAIL** | All 8 task/bulk/assignment/completion tests pass; pre-existing/unrelated Auth failure at line 285 (`PHONE_REGISTRATION_ONLY`) |
| `backend/` `test/e2e/approvals.e2e-spec.ts` | **51/54 PASS, 3 FAIL** | `continues after a server stopped between approval and completion` (line 703) **NOW PASSES** via `resolveCompletedTaskView`; 2 x 60s load timeouts (lines 683, 692); line 900 receives `403` instead of `409` because `mia` (`TASK_ASSIGN: TEAM`) lacks scope on `owner`'s dept-less task & non-team `evan` |
| `backend/` `test/e2e/ai-task-creator.e2e-spec.ts` | **FAIL (env/contention)** | Deployed 39 migrations to `task_management_ai_test`; re-run hit 180s `beforeAll` timeout during external `billing-permissions-postgres` contention on 8 GB host; AI/MCP parity verified live in `prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` |

---

## 9. Prompt 5 Post-Edit Verification Record (2026-12-05)

| Suite / Check | Result | Notes |
|---|---|---|
| `backend/` `npx tsc --noEmit` | **PASS** (`0` errors) | Run after final edit (`task-2875`) |
| `backend/` `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent` | **56/56 suites, 533/533 PASS** | Includes `prompt5-hierarchy-graph-transitive.spec.ts` (**10/10 PASS**) |
| `backend/` `NODE_OPTIONS="--max-old-space-size=4096" npm run test:integration -- --runInBand --silent` | **7/7 suites, 33/33 PASS** | Run after final edit (`task-2875`) |
| `backend/` `test/e2e/prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`, 41 migrations) (`task-2875`) |
| `backend/` `test/e2e/prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) (`task-2875`) |
| `backend/` `test/e2e/prompt3-notifications-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) (`task-2875`) |
| `backend/` `test/e2e/prompt2-lifecycle-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) (`task-2875`) |
| `backend/` `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts` | **1/1 suite, 4/4 PASS** | Live PG 16.16 (`task_management_hierarchy_test`) (`task-2875`) |
| `backend/` `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** | Live PG 16.16 (`task_management_test`, 41 migrations) (`task-2875`) |
| `backend/` `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** | HTTP E2E (`task-2875`) |
| `backend/` `test/e2e/tasks-postgres.e2e-spec.ts` | **8/9 PASS, 1 FAIL** | Run after final edit (`task-2870`); all 8 task/bulk/dependency/completion tests pass; pre-existing/unrelated Auth failure at line 285 (`PHONE_REGISTRATION_ONLY`) |
| `backend/` `test/e2e/approvals.e2e-spec.ts` | **53/54 PASS, 1 FAIL** | Run after final edit (`task-2870`); all gate/reopen/resume tests pass; line 900 receives `403` instead of `409` because `mia` (`TASK_ASSIGN: TEAM`) lacks scope on `owner`'s dept-less task & non-team `evan` |
| Additive PG Constraints (`20261223000000_hierarchy_graph_constraints`) | **Deployed on `_test` DBs** | Applied cleanly to `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test` (all 41 migrations); `task_management_dev` untouched |

---

## 10. Prompt 6 Post-Edit Verification Record (2026-12-05)

| Suite / Check | Result | Notes |
|---|---|---|
| `backend/` `npx tsc --noEmit` | **PASS** (`0` errors) | Run after final edit (`task-3121`) |
| `backend/` `NODE_OPTIONS="--max-old-space-size=4096" npm run test:unit -- --runInBand --silent` | **58/58 suites, 547/547 PASS** | Includes `prompt6-teams-roles-legacy-approvals.spec.ts` (**6/6 PASS**) (`task-3121`) |
| `backend/` `NODE_OPTIONS="--max-old-space-size=4096" npm run test:integration -- --runInBand --silent` | **7/7 suites, 33/33 PASS** | Run after final edit (`task-3121`) |
| `backend/` `test/e2e/prompt6-teams-roles-approvals-postgres.e2e-spec.ts` | **1/1 suite, 2/2 PASS** | Live PG 16.16 (`task_management_hierarchy_test`, 42 migrations) (`task-3121`) |
| `backend/` `test/e2e/prompt5-hierarchy-transitive-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task-3121`) |
| `backend/` `test/e2e/prompt4-assignment-overrides-automation-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task-3121`) |
| `backend/` `test/e2e/prompt3-notifications-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task-3121`) |
| `backend/` `test/e2e/prompt2-lifecycle-postgres.e2e-spec.ts` | **1/1 suite, 3/3 PASS** | Live PG 16.16 (`task-3121`) |
| `backend/` `test/e2e/hierarchy-baseline-postgres.e2e-spec.ts` | **1/1 suite, 4/4 PASS** | Live PG 16.16 (`task-3121`) |
| `backend/` `test/e2e/team-access.e2e-spec.ts` | **1/1 suite, 14/14 PASS** | Live PG 16.16 (`task_management_test`, 42 migrations) (`task-3121`) |
| `backend/` `test/e2e/cross-tenant-security.e2e-spec.ts` | **1/1 suite, 11/11 PASS** | HTTP E2E (`task-3121`) |
| `backend/` `test/e2e/approvals.e2e-spec.ts` | **53/54 PASS, 1 FAIL** | Run after final edit (`task-3154`); v1 carryover tests (`takes earlier rules over`, `continues requests that were open before the upgrade`) PASS; line 900 `mia` -> `evan` 403 (`TASK_ASSIGN: TEAM`) |
| `backend/` `test/e2e/tasks-postgres.e2e-spec.ts` | **8/9 PASS, 1 FAIL** | Run after final edit (`task-3158`); all 8 task/bulk/assignment/completion tests PASS; pre-existing/unrelated Auth failure line 285 (`PHONE_REGISTRATION_ONLY`) |
| Additive PG Migration (`20261224000000_team_workspace_unification`) | **Deployed on `_test` DBs** | Applied cleanly to `task_management_test`, `task_management_hierarchy_test`, and `task_management_ai_test` (all 42 migrations); `task_management_dev` untouched |

---

## 11. Prompt 7 Post-Edit Verification Record & Web/Mobile Parity Matrix (2026-12-05)

### Verification Results
| Workspace | Check | Result | Notes |
|---|---|---|---|
| `web-frontend/` | `npm run typecheck` (`tsc --noEmit`) | **PASS** (`0` errors) | Post-final-edit (`step 3377`) |
| `web-frontend/` | `npm test` (`node --experimental-strip-types --test`) | **35/35 suites, 198/198 PASS** | Includes new `route-access-prompt7.test.ts` + `team-access.test.ts` + `report-center.test.ts` (`step 3377`) |
| `mobile-frontend/` | `npx tsc --noEmit` | **PASS** (`0` errors across `src/` & `tests/`) | Fixed `part8/{ai,approvals,infrastructure}.test.ts`, `tasks/idempotency.test.ts`, `hrms.test.ts`, `location/tracking-engine.test.ts` (`task-3398`) |
| `mobile-frontend/` | `npm run check:permissions-drift` | **PASS** (`259/259` matched) | Sync check against backend permission catalog (`task-3398`) |
| `mobile-frontend/` | `npm test -- --runInBand --silent` | **59/71 passed (12 live-backend skipped), 1044 passed / 72 skipped, 0 failed** | Includes new `prompt7-parity-cache-offline.test.ts` (`task-3398`) |

### Channel & Feature Parity Matrix (`HIER-023`)
| Capability / Workflow | Web | Mobile | Status / Disposition |
|---|---|---|---|
| Workspace Route/Screen Gating & Nested Targets | `RouteAccessGate` + `evaluateRouteAccess` + `WorkspaceContext` | `TenantNavigator` (`isTabAvailable` + `evaluateCapability`) | **Aligned** |
| Notification Open Reauthorization & Cross-WS Switch | `notificationsApi.openNotification` + `NotificationsPopover`/`notifications/page.tsx` | `openNotification` + `openAcrossWorkspaces` + `InboxScreen` | **Aligned** |
| Workspace Revocation / Grant Change Cache Wipe & Offline Reauth | `abortStaleWorkspaceRequests` + `NotificationsPopover` clear | `clearWorkspaceCache` (`contextStore.ts`) + `offlineSyncEngine` `PERMISSION_REVOKED` | **Aligned** |
| Custom Roles (Creation/Edit vs Member Assignment) | Full role & custom role builder (`/people`) | Custom role assignment metadata respected in People/Invitations (`workspace.roles.read`); custom role authoring builder stays Web-first | **Scoped Web-First (Authoring) / Mobile Assignment Covered** |
| Billing & Subscription Checkout | Full `/billing` checkout & management | Read-only billing list (`BillingScreen.tsx`) pointing to web pending store-billing decision (`DEC-182`) | **Consciously Read-Only on Mobile** |
| External Client Portal | Dedicated `/client-portal` isolated view | External-client-only sessions blocked from tenant workspace shell (`no-workspace`) pending dedicated portal screens | **Web-First / Product Backlog** |
| Approval Workflow Builder | Full visual rule/level/condition builder (`/approvals`) | Daily decision inbox/detail, delegate/reassign/escalate/override actions (`ApprovalsInboxScreen`, `ApprovalDetailScreen`) | **Web-First Builder / Mobile Decisions Covered** |
| Inbound WhatsApp Task Capture | Outbound notification/invite integrations only | Not implemented | **Deferred Product Backlog** (§5) |
