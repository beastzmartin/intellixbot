# Intellix.Bot Mobile Navigation Standards (canonical)

> `CANONICAL` (`DEC-326`). Bottom navigation, headers, stacks, workspace switching and permission-aware visibility.
> **No second permission system.** Mobile navigation is derived from what the server already decides. The client only reads it.

## 1. The access model the UI must follow (server-owned)

The backend resolves access in four layers. All four already exist; the client must not re-implement any of them.

| Layer | Where it is decided | What mobile receives |
|---|---|---|
| 1. Plan entitlement (SaaS catalog, `entitlements.service.ts`) | Backend SaaS core | Effect shows up in layers 2–4 and in `403`s |
| 2. Workspace enabled modules (`enabledModules`: `tasks`, `projects`, `ideas`, `employees`, `departments`, `clients`, `templates`, `checklists`, `attendance`, `leave`, `hrms`, `approvals`, `automation`, `reports`, `activity`, `time_tracking`, `calendar`, `integrations`, `billing`) | `user-context.service.ts` | `/me/context` → workspace `enabledModules` (`IMPLEMENTED` parse in `api/responses.ts`) |
| 3. Member module access (`membership.moduleAccess`, `false` = blocked) | `user-context.service.ts` → `memberModuleAccess` | in `/me/context`; **not read by mobile today** |
| 4. Role permissions (`activePermissions` / switch `effectivePermissions`) | RBAC | `contextStore` → `access/capabilities.ts` (`IMPLEMENTED`) |

The server also returns **`navigation`** from `/me/context`: `resolveAuthorizedNavigation()` (`backend/src/modules/user-context/constants/navigation-registry.constant.ts`) applies layers 2–4 (`requiredModule`, `memberModuleAccess[key] === false`, `requiredPermissions` / `requiredAnyPermissions`, personal/guest/owner rules) and returns grouped items with stable ids (`tasks`, `my-tasks`, `projects`, `ideas`, `approvals`, `people`, `departments`, `reports`, `attendance-home`, `attendance-leave`, `hrms-me`, `hrms-dashboard`, …). Mobile does **not** consume it today.

### 1.1 Visibility rule (canonical)

A mobile destination (tab, quick tile, home section, list row, deep link) is shown when:

```
capability(id) === 'allowed'                       // access/capabilities.ts (IMPLEMENTED)
AND module enabled for the workspace                // enabledModules (IMPLEMENTED on Home only)
AND server navigation includes the matching item id // when /me/context.navigation is present (PROPOSED)
```

- `unresolved` capability → not rendered yet (no flash of a tab that then disappears).
- The third clause reuses the server resolver; it adds no client rules. Mapping table below is the only client-side knowledge: which mobile destination corresponds to which server navigation id.
- The server still authorises every request. A `403` after a hidden-state mismatch shows a toast and triggers a `/me/context` refresh.

| Mobile destination | Capability (`access/capabilities.ts`) | Module | Server nav id |
|---|---|---|---|
| Home tab | none (always in a confirmed scope) | — | `dashboard` |
| Tasks tab | `tasks.read` | `tasks` | `tasks` / `my-tasks` |
| Approvals tab | `approvals.read` | `approvals` | `approvals` |
| Projects tab (DEC-336) | `projects.read` | `projects` | `projects` |
| More tab (DEC-336) | none (always) | — | — |
| Ideas (More stack) | `ideas.read` | `ideas` | `ideas` |
| Directory (More stack) | `directory.people` / `directory.departments` / `directory.teams` (offered unless refused), else `hrms.directory` → HRMS directory | `employees` / `departments` / `hrms` | `people` / `departments` / `hrms-directory` |
| Workspace administration (More) | `invitations.create`, `people.add`, `invitations.sent`, `roles.read`, `settings.workspace`, `attendance.manage`, `billing.read` | — | `settings` / `billing` / `attendance-settings` |
| Workload (Home/More stack) | `workload.read` (server nav uses the same key since DEC-336) | — | `workload` |
| Attendance (Home stack) | attendance capability | `attendance` | `attendance-home` |
| Leave (Home stack) | leave capability | `leave` | `attendance-leave` |
| HRMS (Home stack) | HRMS capability | `hrms` | `hrms-me` / `hrms-dashboard` |
| Reports (Home stack) | reports capability | `reports` | `reports` |
| Activity feed | activity capability | `activity` | `activity` |

Gaps today (tracked in `.ai/KNOWN_ISSUES.md` `UIX-014`): tabs check capability only (not `enabledModules`), `memberModuleAccess` and `navigation` are ignored. Closing them is a client-only change: read existing fields, no backend change.

## 2. Bottom navigation

### 2.1 Today (`IMPLEMENTED`, `navigation/TenantNavigator.tsx`, DEC-336)
- 5 tabs from `TENANT_TABS`: Home, Tasks, Approvals, Projects, More (Home and More always; the others by capability). Ideas and Directory live in the More stack. Account lives in the header avatar.
- Glyphs: `workspace`, `tasks`, `approvals`, `projects` (FolderKanban), `more` (Ellipsis); Lucide, stroke 1.75.
- Filtered by `isTabAvailable()` (`navigation/registry.ts`) against `evaluateCapability`.
- Active: `brandSubtle` pill (68 × 32, radius 16) behind a 22 pt Lucide `Glyph` tinted `brandPrimary`; inactive `textSecondary`; label `caption` 11 below icon.
- Bar: `surface`, top hairline, height 60 + bottom inset, hidden with keyboard.
- Approvals badge: server `approval-dashboard` "awaiting my decision" count, `99+` cap, spoken in the tab label.

### 2.2 Target (`PROPOSED`)
| Element | Spec |
|---|---|
| Bar | `surface` (elevated white), hairline top, height 60 + inset, no shadow. |
| Active pill | `surfaceInverse` (`#202124` light / `#F2F3F5` dark), 56–68 × 32, radius full, behind the icon only. |
| Active icon | 22 pt, `textInverse` on the pill (16.1:1), stroke 1.75. |
| Active label | `labelSm` 12 / 600, `textPrimary`. |
| Inactive icon + label | `textSecondary` (`#666B75`, 5.35:1), label 500. |
| Badge | `CountBadge`: `statusDanger` fill for "needs action" counts, white text, positioned top-right of the icon; never a dot without a count. |
| Motion | Pill cross-fades/slides within `motion.base` 200 ms; none under reduced motion. Light haptic on tab change is **not** used (rule: no haptics on navigation). |
| Count | 3–5 tabs. If capabilities leave 1 tab, hide the bar entirely; 2 tabs still show the bar. |
| Order | Fixed: Home, Tasks, Approvals, Projects, More (DEC-336). A hidden tab collapses; others keep order. |
| A11y | `tabBarAccessibilityLabel` = title (+ badge text). Selected state announced by the navigator. Target ≥ 48. |

The accent blue is **not** used for the active tab in the target; graphite is the active state, blue stays for in-content interaction.

### 2.3 What may become a tab
Only destinations used daily by most roles. Attendance as a tab is allowed (`Glyph` `attendance` exists) only for workspaces where the server resolves attendance as the primary module (for example `/me/context` `lastModule` / dashboard context says attendance) — `PROPOSED`, requires owner decision; never add a sixth tab.

## 3. Headers

- Tab roots: `WorkspaceHeaderTitle` (tap opens `WorkspaceSwitcherSheet`) + `TenantHeaderActions` (Search, Notifications with unread count from `/notifications/unread-by-workspace`, avatar → Account).
- Pushed screens: back + title + ≤ 2 actions; more in `ActionMenuSheet`.
- Large content title (`titleScreen`) on roots below the header is optional `PROPOSED`; never both a large title and a header title saying the same thing.

## 4. Stacks and routes

- One native stack per tab (`IMPLEMENTED`). Typed params in `navigation/types.ts`. New screens register in the owning tab's stack and in `types.ts`.
- Cross-tab opens use `rootNavigation.navigate('Tenant', {screen, params})` or `openTarget` (`navigation/openTarget.ts`) for notification/deep-link targets.
- Module screens without a tab (Attendance, Leave, HRMS, Reports, Workload, Analytics, AI, Activity, Search, My Work, Dashboard, Inbox, Invitations, …) are declared once in `moduleScreens()` and mounted in both the Home and More stacks (`ModuleStackParamList`), so opening one from More keeps the More tab active (DEC-336).
- More stack adds: `MoreHub` (root), Ideas screens, Directory screens, `WorkspaceRoles`, `WorkspaceModules`, `AttendanceSettingsSummary`, `Billing`. Projects tab stack: `ProjectsHome`, `ProjectDetail`, `TaskDetail`.
- Every deep-link/notification target resolves through `navigation/targetRoutes.ts` (`routeForTarget`, `requiredCapabilityForTarget`); `tests/unit/more-hub/more-hub-model.test.ts` checks each target kind against the registered screens.
- Sheets for create/edit/pick flows; full screens for content with its own navigation.

## 5. Workspace switching

- `WorkspaceSwitcherSheet` → `POST /me/context/switch-workspace` (`contextStore`).
- On commit, the tenant tree remounts (keyed `accountId:epoch`): stacks, search, cursors reset; late responses from the old scope are dropped (`IMPLEMENTED`).
- Tabs and Home recompute from the new capabilities and modules. If the previous tab is no longer available, land on Home.
- Unread counts per workspace come from `/notifications/unread-by-workspace`; show the count in the switcher rows, not as an extra badge on Home.
- Switching shows the new workspace name in the header immediately; content shows skeletons, not the old workspace's data.

## 6. Deep links and notifications

- `infrastructure/deep-linking` parses; `isDeepLinkInScope` checks; `openAcrossWorkspaces` switches workspace when needed (`IMPLEMENTED`).
- A target whose destination is hidden by §1.1 opens a `ScreenState` (denied or module off), never a crash or blank screen.

## 7. Agent rules

1. Never add a tab, quick tile or route without a capability id from `access/capabilities.ts` (add the capability there, citing the backend check, if missing).
2. Never gate by role name (`OWNER`, `ADMIN`) on the client.
3. Never cache visibility beyond the scope epoch.
4. Update the mapping table in §1.1 when a destination is added.
