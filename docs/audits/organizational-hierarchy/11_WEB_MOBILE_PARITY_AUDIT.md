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
