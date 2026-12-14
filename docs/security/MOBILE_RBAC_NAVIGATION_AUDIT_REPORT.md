# Mobile Authorization, Deep Linking, Offline Isolation & Navigation UX Hardening Report (`DEC-366`)

- **Date**: 2026-12-13
- **Status**: `IMPLEMENTED`, uncommitted on working tree (`feat/mobile-app`), not deployed
- **Scope**: `mobile-frontend/` capability model, Directory tab isolation, deep linking, fail-closed contextual menus, role-aware navigation & live revocation recovery, workspace-switch & offline outbox protection, and attendance/approval UX guards

---

## 1. Confirmed Findings & Remediations

1. **Strict `allowed` / `denied` / `unresolved` Capability Evaluation & Directory Tab Isolation (`capabilities.ts`, `moreHub.ts`, `DirectoryHomeScreen.tsx`, `DetailScreens.tsx`, `WorkspaceHomeScreen.tsx`, `StructureAdminPanels.tsx`, `OrganizationInvitationsScreen.tsx`)**
   - Eliminated fail-open `!== 'denied'` checks across `DirectoryHomeScreen.tsx`, `TeamDetailScreen` (`DetailScreens.tsx`), `OrganizationInvitationsScreen.tsx`, `TeamAdminPanel` (`StructureAdminPanels.tsx`), `WorkspaceHomeScreen.tsx`, and `moreHub.ts`: every UI, query, and navigation guard now checks strictly `=== 'allowed'`, so `'unresolved'` is never treated as `'allowed'`.
   - Split Directory (`DirectoryHomeScreen.tsx` & `moreHub.ts`) so `directory.teams`, `directory.people`, and `directory.departments` are evaluated and rendered strictly individually: holding `directory.teams` routes `DirectoryHome` specifically to `{segment: 'teams'}` and never exposes People or Departments tabs or triggers `loadPeoplePage` / `loadDepartmentsPage`.
   - Aligned `capabilities.ts` with backend `tasks.service.ts`, `project-collaboration.service.ts`, `dashboards.service.ts`, and `field-workforce.service.ts`:
     - Updated `tasks.comment` -> `comment.create`, `tasks.attach` -> `attachment.create`, plus `tasks.comment.deleteOwn`, `tasks.attach.deleteOwn`, `projects.comment`, `projects.comment.moderate`, `dashboard.custom`, `dashboard.manage`, `attendance.edit`, `attendance.ops`, `attendance.field`, and `leave.decide`.
     - Excluded `search.read` and `teams.*` / `invitations.*` for external clients (`EXTERNAL_CLIENT`), and excluded `dashboard.custom` / `dashboard.manage` for `GUEST` and external clients.

2. **Deep-Link Validation & Screen/Resource Entry Guards (`deepLinkParser.ts`, `targetRoutes.ts`, `TenantNavigator.tsx`, `SearchScreen.tsx`, `DashboardScreen.tsx`, `useHomeDashboard.ts`, `HrmsEmployeeProfileScreen.tsx`, `ApprovalDetailScreen.tsx`, `useApprovals.ts`, `TeamAttendanceScreen.tsx`, `MobileOperationsInboxPanel.tsx`, `MobileTeamFieldBoardPanel.tsx`, `ProjectDetailScreen.tsx`, `ReportDetailScreen.tsx`, `IdeaDetailScreen.tsx`)**
   - Hardened `deepLinkParser.ts` to also inspect `?workspaceId=` on non-`/workspaces/:id` URLs and reject mismatched path vs query workspace IDs (closing cross-workspace bypass via query-string deep links).
   - Fixed `targetRoutes.ts` capability mapping across Field workforce (`attendance.field`), Operations (`attendance.ops`), Attendance team/crew (`attendance.team`), Leave reject (`leave.reject`), Leave approvals (`leave.decide`), HRMS Manager Hub (`hrms.managerHub`), HRMS Self-Service (`hrms.selfService`), Employee profiles (`hrms_employee` -> `hrms.directory`, `directory_person` -> `directory.people`), Search (`search.read`), Dashboards (`dashboard.read` / `dashboard.custom`), Approvals (`approvals.read`), Tasks (`tasks.read`), and Projects (`projects.read`).
   - Replaced fail-open `=== 'denied'` guard in `TenantNavigator.tsx` with strict `!states.some(st => st === 'allowed')`, plus module availability and `isDeepLinkInScope` verification prior to navigation.
   - Enforced post-navigation capability + `workspaceId` (`sameScope`) checks in `HrmsEmployeeProfileScreen`, `SearchScreen`, `DashboardScreen`, `TeamAttendanceScreen` (`DAILY` / `MATRIX` / `OPS` / `CREW` / `FIELD`), `TaskDetailScreen`, `ApprovalDetailScreen`, `ProjectDetailScreen`, `ReportDetailScreen`, and `IdeaDetailScreen`.

3. **Eliminated Fail-Open Contextual UI Controls (`TaskDetailScreen.tsx`, `CommentsTab.tsx`, `FilesTab.tsx`, `DiscussionTab.tsx`, `StructureTab.tsx`, `ChecklistItemPanel.tsx`, `TimeTrackingSection.tsx`, `ApprovalDetailScreen.tsx`)**
   - Removed all `?? true` fail-open defaults on `actionCapabilities` in `TaskDetailScreen.tsx`, `CommentsTab.tsx`, and `FilesTab.tsx`.
   - Enforced ownership (`scope.accountId !== '' && comment.authorId === scope.accountId`) + moderation capability (`comment.delete` / `attachment.delete` / `edit_project`) in `CommentsTab.tsx`, `FilesTab.tsx`, and `DiscussionTab.tsx`; fixed nested reply deletion in `CommentsTab.tsx` where tapping Delete on a nested reply previously targeted the parent comment ID instead of the reply's own ID.
   - Gated Pin/Unpin, Composer, Edit, and Delete in `DiscussionTab.tsx`; separated `projects.activity` vs `perms?.view_reports === true` on `ProjectDetailScreen` Reports tab; gated required checklist-item deletion on `checklist.configure` and submissions fetch on `checklist.review | checklist.toggle | checklist.edit` in `ChecklistItemPanel.tsx`; gated own time entry deletion strictly on `entry.userId === scope.accountId && canTrack` (foreign requires `time.manageOthers`) in `TimeTrackingSection.tsx`; gated `ApprovalDetailScreen` Linked Task navigation on `tasks.read` and filtered approval actions against resolved `approvals.*` capabilities.

4. **Role-Aware Navigation Recovery, Workspace Switching & Offline Outbox Isolation (`navigationRecovery.ts`, `navigation/index.tsx`, `TenantNavigator.tsx`, `syncEngine.ts`, `useCachedScopedQuery.ts`, `attendanceOfflineService.ts`, `taskOfflineService.ts`, `checklistOfflineService.ts`, `locationOfflineService.ts`, `projectOfflineService.ts`)**
   - Created `mobile-frontend/src/navigation/navigationRecovery.ts` (`requiredCapabilitiesForRoute`, `isRouteAuthorized`, `extractActiveRouteChain`, `needsNavigationRecovery`) and wired live recovery in `TenantNavigator.tsx` so revoking a module, permission, or switching workspaces immediately navigates away from now-unauthorized focused routes/segments/tabs.
   - Hardened `withMountedScope` (`navigation/index.tsx`) to return `null` immediately unless `shell.phase === 'ready'` with matching `epoch`, `accountId`, and `workspaceId`.
   - Hardened `useCachedScopedQuery.ts` to drop previous-workspace cached fallback snapshots synchronously when `scopeKey` changes.
   - Added `isScopeCurrent` checks, per-epoch flush queueing, per-mutation scope + capability gates in `syncEngine.ts`, and strict `accountId` / `workspaceId` / `organizationId` verification inside all 5 replay services (`attendanceOfflineService`, `taskOfflineService`, `checklistOfflineService`, `locationOfflineService`, `projectOfflineService`) so cross-workspace or stale queued mutations never dispatch HTTP writes.

5. **Attendance Verification & Approval UX States (`verification.ts`, `TodayAttendanceCard.tsx`, `AttendanceHomeScreen.tsx`, `MobileOperationsInboxPanel.tsx`)**
   - Removed fail-open `!== false` checks in `verification.ts` for `TRUSTED_DEVICE` and `NETWORK`: required checks now require explicit `=== true` and surface distinct `'Device verification pending'` / `'Untrusted device'` and `'Network unverified'` / `'Restricted network'` messages.
   - Fixed `TodayAttendanceCard.tsx` `heroCheckOutButton` to enforce `verificationEval.canInitiatePunch` when `checkOutVerificationPolicy !== 'NONE'`, and disabled `Retry sync` while offline with explicit offline waiting label.
   - Added inline error and success notice handling (`appealNotice`) for verification appeal submissions in `AttendanceHomeScreen.tsx`.
   - Removed invalid `actionsAllowed.canDecide` reference in `MobileOperationsInboxPanel.tsx` and gated individual Approve / Request proof / Ask changes / Reject buttons from server `actionsAllowed`.

---

## 2. Modified & Created Files

### Created
- `mobile-frontend/src/navigation/navigationRecovery.ts`
- `mobile-frontend/tests/unit/security/mobile-rbac-navigation-hardening.test.ts`
- `mobile-frontend/tests/unit/security/mobile-ui-security-guards.test.tsx`
- `docs/security/MOBILE_RBAC_NAVIGATION_AUDIT_REPORT.md`

### Modified
- `mobile-frontend/src/access/capabilities.ts`
- `mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`
- `mobile-frontend/src/navigation/{TenantNavigator.tsx,index.tsx,targetRoutes.ts}`
- `mobile-frontend/src/infrastructure/offline/{syncEngine.ts,useCachedScopedQuery.ts}`
- `mobile-frontend/src/features/workspaces/{moreHub.ts,screens/WorkspaceHomeScreen.tsx}`
- `mobile-frontend/src/features/directory/screens/{DirectoryHomeScreen.tsx,DetailScreens.tsx}`
- `mobile-frontend/src/features/people/screens/{OrganizationInvitationsScreen.tsx,StructureAdminPanels.tsx}`
- `mobile-frontend/src/features/hrms/screens/HrmsEmployeeProfileScreen.tsx`
- `mobile-frontend/src/features/daily/screens/{DashboardScreen.tsx,SearchScreen.tsx}`
- `mobile-frontend/src/features/dashboards/useHomeDashboard.ts`
- `mobile-frontend/src/features/approvals/{hooks/useApprovals.ts,screens/ApprovalDetailScreen.tsx}`
- `mobile-frontend/src/features/attendance/{verification.ts,attendanceOfflineService.ts,screens/AttendanceHomeScreen.tsx,screens/TeamAttendanceScreen.tsx,components/MobileOperationsInboxPanel.tsx,components/MobileTeamFieldBoardPanel.tsx,components/TodayAttendanceCard.tsx}`
- `mobile-frontend/src/features/projects/{projectOfflineService.ts,screens/ProjectDetailScreen.tsx,tabs/DiscussionTab.tsx,tabs/StructureTab.tsx}`
- `mobile-frontend/src/features/tasks/{detail/TaskDetailScreen.tsx,detail/CommentsTab.tsx,detail/FilesTab.tsx,structure/ChecklistItemPanel.tsx,time/TimeTrackingSection.tsx,collab/taskOfflineService.ts,collab/checklistOfflineService.ts,location/locationOfflineService.ts}`
- `mobile-frontend/src/features/reports/screens/ReportDetailScreen.tsx`
- `mobile-frontend/src/features/ideas/screens/IdeaDetailScreen.tsx`
- `mobile-frontend/tests/unit/{design/part1-graphite-screens.test.tsx,location/task-location.test.ts,more-hub/more-hub-model.test.ts,part10/contract-part10.test.ts,projects-approvals-ideas-redesign.test.tsx}`

---

## 3. Verification Results (Post-Final Code Edit)

| Check | Command | Result |
| --- | --- | --- |
| **ESLint (`--quiet`)** | `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=1536" npm run lint -- --quiet` | **0 errors, 0 warnings** (exit 0) |
| **Permission Key Drift** | `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=1536" npm run check:permissions-drift` | **OK: 306 permission keys match the backend registry.** |
| **Mobile TypeScript** | `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=1536" npx tsc --noEmit` | **0 errors** (exit 0) |
| **Mobile Unit Suites** | `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=1536" npx jest tests/unit --runInBand` | **85/85 suites, 1342/1342 tests PASS**, 0 failed, 0 skipped (`9.352 s`) — includes 32 new security/navigation tests across `mobile-rbac-navigation-hardening.test.ts` and `mobile-ui-security-guards.test.tsx` |

---

## 4. Residual Scope / Notes
- Resolved local `TASK-SEC-MOB-NM`: unlinked circular `mobile-frontend/node_modules` symlink and restored 1068 dependencies with `npm ci --prefer-offline --no-audit --no-fund --ignore-scripts`. Note: `git ls-files -s mobile-frontend/node_modules` shows a legacy mode-`120000` tracked symlink in the index (`D` in working tree); unstage/remove from git index (`git rm --cached mobile-frontend/node_modules`) when committing.
- Native device / simulator end-to-end interactive walkthrough remains unexecuted (pending `REL-BLK-001` native project binaries); all automated unit, component render, offline replay, capability, deep-link, and recovery checks ran against mocked transports and passed.
