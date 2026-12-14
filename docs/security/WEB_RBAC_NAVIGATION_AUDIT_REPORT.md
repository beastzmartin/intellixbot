# Web Authorization, Navigation & Enterprise UX Hardening Report (`DEC-365`)

- **Date**: 2026-12-13
- **Status**: `IMPLEMENTED`, uncommitted on working tree, not deployed
- **Scope**: `web-frontend/` route guards, sidebar/mobile/header navigation, Command Palette, fail-closed UI defaults, page action controls, and shared/personal custom dashboards (`web-frontend/` + `backend/` authorization parity)

---

## 1. Confirmed Findings & Remediations

1. **Removed Generic Module-Only Route Fallback & Closed Permissive Route Leaks (`web-frontend/src/lib/workspace/route-access.ts`, `module-visibility.ts`, `RouteAccessGate.tsx`)**
   - Eliminated `ROUTE_MODULE_FALLBACK` so no business route falls back to module visibility alone without explicit RBAC checks.
   - Mapped `/alerts-wallet`, `/dashboards`, `/dashboard`, `/notifications`, `/support`, `/affiliate`, `/my-tasks`, `/today`, `/upcoming`, `/overdue`, `/inbox`, `/projects` (+ nested dynamic subroutes), `/calendar`, `/integrations` (+ `/connected`, `/activity`, `/settings`), `/settings/tasks`, `/attendance/operations`, `/attendance/field`, and `/attendance/reports` with explicit permission requirements, `requiredModule`, `excludeInPersonal`, `excludeForGuest`, `scope`, and `accountLevel` metadata.
   - Removed `task.create` from `/settings/tasks` (`orPermissions` now requires admin/settings keys or granular `task_settings.*.manage` keys).
   - Tightened `/attendance/operations` to require `attendance.approve | attendance.edit | attendance.manage` and `/attendance/field` to require `attendance.approve | attendance.edit | attendance.manage | location_intel.live_view | location_intel.places_manage` (preventing plain `attendance.view` employees from entering ops/field consoles).
   - Tightened `/attendance/reports` to enforce both `reports.view` and `attendance.view` (`requiredAllPermissions`).
   - Preserved legitimate account-level access for `/notifications`, `/support`, and `/affiliate` (while keeping `/support` workspace grants gated on `settings.security` and excluding `GUEST` / external-client-only accounts from `/affiliate`).
   - Updated `ROUTE_TO_MODULE` in `module-visibility.ts` so `/integrations` covers all integration subroutes and work routes map cleanly to `tasks`.

2. **Sidebar, MobileNav, Header & Server Navigation Parity (`backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `navigation-fallback.ts`, `navigation-registry.ts`, `Sidebar.tsx`, `MobileNav.tsx`, `Header.tsx`)**
   - Gated `integrations-all`, `integrations-connected`, and `integrations-activity` on `requiredModule: 'integrations'`, `excludeInPersonal: true`, `excludeForGuest: true`, and `requiredAnyPermissions: ['integrations.read', 'integrations.manage']`.
   - Fixed `templates` `requiredModule` from `'tasks'` to `'templates'` and tightened `inbox`/`today`/`upcoming`/`my-tasks`/`ideas`/`checklists`/`approvals`/`calendar`/`dashboards`/`attendance-operations`/`attendance-field`/`task-settings`.
   - Hardened `Sidebar.tsx` and `MobileNav.tsx` to render a loading skeleton until workspace context settles (`hasResolvedContext && !isLoading && !isSwitching`), hide `Invite` actions while unresolved, and filter every item through `evaluateRouteAccess`.
   - Hardened `Header.tsx` to gate `"New task"` on resolved `isModuleEnabled('tasks') && hasPermission('task.create')`, gate `"My work"` against unresolved/guest/external-client states, and route external clients to `/client-portal` on the brand link.

3. **Command Palette & Global Shell Protection (`web-frontend/src/lib/navigation/command-palette.ts`, `CommandPalette.tsx`, `AppShell.tsx`)**
   - Moved command filtering into pure helper `filterAuthorizedCommandDescriptors` backed by `evaluateRouteAccess`, `hasResolvedContext`, module availability, and role permissions.
   - Filtered quick actions (`new-task`, `new-task-ai`), `Client portal` (`clientOnly`), `integrations`, `dashboards`, `alerts-wallet`, `settings/tasks`, `attendance/operations`, `attendance/field`, and `/search` result links before rendering or fetching.
   - Gated `AppShell.tsx` `QuickCreateTaskModal`, `AddPersonModal`, and the `workspace:open-invite` event listener against unauthorized callers.

4. **Eliminated Fail-Open UI Defaults & Protected Action Controls**
   - Created fail-closed helper `resolveProjectActionPermissions` (`web-frontend/src/lib/workspace/project-permissions.ts`): missing/null `currentUserPermissions` never defaults to `true`.
   - Replaced fail-open `: true` / `!== false` defaults across `ProjectActionMenu.tsx`, `useProjectsHub.tsx`, `ProjectsArchivedView.tsx`, `projects/[projectId]/page.tsx`, `ProjectCommentsTab.tsx`, `ProjectTasksSectionsTab.tsx`, `ProjectTeamModals.tsx`, `ReportBuilderModal.tsx`, and `TaskMoreActionsMenu.tsx`.
   - Gated create/edit/delete/member/role/reschedule/toggle controls across `DepartmentCard.tsx`, `departments/page.tsx`, `departments/[departmentId]/page.tsx`, `today/page.tsx`, `upcoming/page.tsx`, `overdue/page.tsx`, `inbox/page.tsx`, `calendar/page.tsx`, `CommandCenter.tsx` (removed `notifications.view` bypass & added fetch guard), and `integrations/connected/page.tsx` (gated workspace connection `Test` / `Pause` actions).

5. **Dashboard Management & Shared vs Personal Separation (`web-frontend/src/app/dashboards/page.tsx`, `custom-dashboard-permissions.ts`, `dashboards.api.ts`, `backend/src/modules/dashboards/services/dashboards.service.ts`)**
   - Removed automatic creation of `"Main Executive Dashboard"` in `DashboardsPage`.
   - Enforced `PermissionKey.DASHBOARD_MANAGE` (`dashboard.manage`) on backend creation, modification, deletion, `isDefault`, and widget mutations for shared (`WORKSPACE` / non-`PRIVATE`) dashboards—even when `ownerId === userId`—while limiting `dashboard.view` users strictly to their own `PRIVATE` (`scopeType: 'PERSONAL'`) dashboards and blocking `GUEST`/external client access.
   - Split `/dashboards` UI cleanly into **Personal dashboards** vs **Shared workspace dashboards**, displaying ownership/read-only indicators and gating creation, widget edits, and deletion strictly by role.
   - Added automatic `refreshContext()` recovery in `/dashboard` and `/dashboards` if backend authorization changes mid-session (`403`).

---

## 2. Modified & Created Files

### Created
- `web-frontend/src/lib/navigation/command-palette.ts`
- `web-frontend/src/lib/workspace/project-permissions.ts`
- `web-frontend/src/lib/workspace/custom-dashboard-permissions.ts`
- `web-frontend/tests/unit/web-authorization-ux.test.ts`
- `backend/test/unit/dashboards-authorization.unit.spec.ts`
- `docs/security/WEB_RBAC_NAVIGATION_AUDIT_REPORT.md`

### Modified
- `web-frontend/src/lib/workspace/route-access.ts`
- `web-frontend/src/lib/workspace/module-visibility.ts`
- `web-frontend/src/lib/navigation/navigation-fallback.ts`
- `web-frontend/src/lib/navigation/navigation-registry.ts`
- `web-frontend/src/lib/api/dashboards.api.ts`
- `web-frontend/src/components/layout/{AppShell,CommandPalette,Header,MobileNav,RouteAccessGate,Sidebar}.tsx`
- `web-frontend/src/components/command-center/CommandCenter.tsx`
- `web-frontend/src/components/departments/DepartmentCard.tsx`
- `web-frontend/src/components/projects/{ProjectActionMenu,ProjectTeamModals,hub/ProjectsArchivedView,hub/useProjectsHub,tabs/ProjectCommentsTab,tabs/ProjectTasksSectionsTab}.tsx`
- `web-frontend/src/components/reports/ReportBuilderModal.tsx`
- `web-frontend/src/components/tasks/TaskMoreActionsMenu.tsx`
- `web-frontend/src/app/{calendar,dashboard,dashboards,inbox,overdue,today,upcoming}/page.tsx`
- `web-frontend/src/app/departments/{page,[departmentId]/page}.tsx`
- `web-frontend/src/app/integrations/connected/page.tsx`
- `web-frontend/src/app/projects/[projectId]/page.tsx`
- `web-frontend/tests/unit/{attendance-v3-part09,route-access-prompt7,team-access}.test.ts`
- `backend/src/modules/user-context/constants/navigation-registry.constant.ts`
- `backend/src/modules/dashboards/services/dashboards.service.ts`

---

## 3. Verification Results (Post-Final Code Edit)

| Check | Command | Result |
| --- | --- | --- |
| **Web TypeScript** | `cd web-frontend && NODE_OPTIONS="--max-old-space-size=1536" npx tsc --noEmit` | **0 errors** (exit 0) |
| **Web Unit Suites** | `cd web-frontend && NODE_OPTIONS="--max-old-space-size=1536" npm test` | **66/66 suites, 301/301 tests PASS**, 0 failed, 0 skipped (`2276 ms`) |
| **Backend Unit Suites** | `cd backend && NODE_OPTIONS="--max-old-space-size=1536" npx jest test/unit/dashboards-authorization.unit.spec.ts test/unit/navigation-workload-permission.spec.ts test/unit/part1-role-dashboard-navigation.spec.ts --runInBand --globals '{"ts-jest":{"isolatedModules":true}}'` | **3/3 suites, 19/19 tests PASS**, 0 failed (`2.796 s`) |

---

## 4. Residual Scope / Notes
- Live browser session walkthrough across all role accounts (Owner, Manager, HR, Employee, Guest, External Client) remains unexecuted in this terminal session; automated logic and TypeScript compilation coverage is complete.
- Backend test suite executed targeted mocked unit specs under `ts-jest` `isolatedModules: true` to respect local 8 GB Mac RAM limits.
