# Intellix.Bot Mobile Screen Specifications (canonical)

> `CANONICAL` (`DEC-326`). One spec per screen that **exists** in `mobile-frontend/src` (audited 2026-12-09). No spec here describes a feature the app does not have; where a design idea needs new data it is marked `PROPOSED`.
> Every screen also inherits: required states (`MOBILE_UI_UX_RULES.md` §5), components (`MOBILE_COMPONENT_STANDARDS.md`), navigation and visibility (`MOBILE_NAVIGATION_STANDARDS.md`), a11y (`MOBILE_ACCESSIBILITY.md`).
> **Redesign rule:** a spec changes layout and presentation only. API calls, offline behaviour, permission checks, analytics and business rules stay exactly as implemented.

## 0. Spec template (use for new screens)

```
### <Screen name> — `<file path>`
- Job: the one question this screen answers.
- First viewport: what must be visible without scrolling.
- Layout: ordered blocks.
- Components: contracts used.
- Data: endpoints / hooks (existing only).
- Actions: primary, secondary, destructive (with confirm).
- Permissions: capabilities + module.
- Screen-specific states: beyond the standard set.
- Open issues: KNOWN_ISSUES ids.
```

## 1. Home

### 1.1 Workspace Home — `features/workspaces/screens/WorkspaceHomeScreen.tsx` + `features/dashboards/components/HomeDashboard.tsx`
- Job: "What needs me today in this workspace?"
- First viewport: header (switcher, search, notifications, avatar), hero metric, needs-you items.
- Layout (DEC-336): greeting → hero chosen by the active module (Tasks: Today's focus; Attendance: attendance command center; HRMS: HRMS Hub for HR admins, Manager Hub for approvers, My HR Portal for members, never Team attendance) → sections in module order until the person reorders (`MODULE_SECTION_ORDER`: tasks glance first, attendance attendance first, HRMS needs-you first) → "All tools" row to More. No "More workspace tools" list.
- Data rules (DEC-336): `GET /me/analytics` only with `analytics.personal` (never guests/clients; the glance section hides without it); no location-tracking snapshot on mount.
- Components: `HeroMetricCard` (`PROPOSED`), `MetricGrid`, `TodayAttendanceCard`, `TaskRowItem`, `ListGroup`/`ListRow`, `Sheet` (Customize home).
- Data: `useHomeDashboard` (`dashboard-summary`, `me/tasks?filter=upcoming`), `useTodayAttendance`, approvals dashboard, announcements, checklist card.
- Permissions: each block gated (capabilities + `enabledModules`; see nav §1.1).
- Specific states: workspace with no modules beyond Tasks shows a compact home (no empty sections).

### 1.2 Dashboard — `features/daily/screens/DashboardScreen.tsx`
- Job: the server-resolved dashboard for my role, in full.
- Layout: perspective `Chip` row (from server catalog) → widgets in a single column (`DashboardWidget`) → action center (`ActionCenterPanel`).
- Data: the calls already in `features/dashboards/api.ts` and `features/daily/api.ts` (dashboard list, `POST /dashboards/{id}/query`, filter options, action center).
- Rule: unsupported widget types render a neutral "Not available on mobile yet" row, never a fake chart.

### 1.3 My Work — `features/daily/screens/MyWorkScreen.tsx`
- Job: my tasks across all workspaces. Grouped by due (Overdue, Today, Upcoming, No date) with `TaskRowItem` and workspace label. `GET /me/my-work`. Opening a task from another workspace uses `openAcrossWorkspaces`.

### 1.4 Search — `features/daily/screens/SearchScreen.tsx`
- `SearchField` autofocus, recent searches, results grouped by type with counts; `GET /search`. Filtered-empty state.

### 1.5 Activity feed — `features/daily/screens/ActivityFeedScreen.tsx`
- Virtualised timeline (`TimelineItem`) with filter chips; export via sheet; `/workspaces/{id}/activity`.

### 1.6 Saved views — `features/daily/screens/SavedViewsScreens.tsx` (`SavedViewsScreen`, `ViewTasksScreen`)
- List of saved views; view shows tasks with the view's filters as read-only chips.

### 1.7 More hub — `features/workspaces/screens/MoreHubScreen.tsx` + `features/workspaces/moreHub.ts` (DEC-336)
- Job: "Where is everything that is not a tab?"
- First viewport: search field, the active module's shortcuts group.
- Layout: search → groups in order: `<Module> shortcuts` (Tasks tools / Attendance, leave & field / People & HR), Productivity, the other module groups, Dashboards & reports, Workspace administration (admin capabilities only), Account & notifications.
- Components: `SearchField`, `ListGroup`/`ListRow`, `ScreenState` (`empty-search`).
- Data: none of its own (capabilities + `/me/context` snapshot for the received-invitations count).
- Permissions: every row has a capability (`buildMoreHub`); Directory is offered unless the Teams read was refused, else the HRMS directory.

### 1.8 Workspace admin viewers — `features/workspaces/screens/WorkspaceAdminScreens.tsx` (DEC-336)
- Roles (`roles.read`, `GET /workspaces/{id}/roles`), Workspace settings & modules (`settings.workspace`, `/me/context` enabled modules + member module access + "Managed on the web" list), Attendance settings (`attendance.manage`, `GET /workspaces/{id}/attendance/settings`). Read-only; each says changes are made on the web. Loading, denied, offline and error states.

## 2. Tasks

### 2.1 Tasks home — `features/tasks/views/TasksHomeScreen.tsx`
- Job: "What do I work on next?"
- First viewport: view `Segmented`/chips (My Tasks, All Tasks, Created by Me, Inbox, Saved views as present in code), filter chip row, first rows.
- Layout: compact summary line (counts from the loaded set, not invented) → virtualised `TaskRowItem` list grouped by due → FAB (Create).
- Components: `Chip`, `Segmented`, `SearchField`, `TaskRowItem`, `BulkSelection`, `FloatingActionButton`, filter `Sheet`.
- Data: tasks API (`features/tasks/api/tasks.ts`), offline task service.
- Actions: create (FAB → `CreateTaskSheet`), complete (row checkbox), bulk actions (selection mode), more menu (`ActionMenuSheet`).
- Permissions: `tasks.read`; create/edit per task capabilities.
- Related views: `InboxView`, `ArchiveView`, `TrashView`, `TaskTemplatesScreen`, `ChecklistReviewScreen` follow the same list spec.

### 2.2 Task detail — `features/tasks/detail/TaskDetailScreen.tsx`
- Job: understand and update one task.
- First viewport: title, status control, due date, assignees, priority; primary action (Complete / Reopen).
- Layout: header block → schedule (`ScheduleSection`) → description → checklist → tabs (`Segmented`): Details, Comments, Files, Activity → "More options" (advanced fields).
- Components: `StatusTag`, `AvatarStack` (`PROPOSED`), `Segmented`, `MoreOptionsToggle`, `CompletionSheet`, `ProofPanel`, `LocationPanel`, `ActivityAndWatchers`.
- Actions: complete (may require proof per rules), edit (`EditTaskSheet`), duplicate, move, archive, trash (confirm).
- Specific states: completion blocked by rules → explain which rule; offline edits show pending.

### 2.3 Create / edit task — `features/tasks/editor/CreateTaskSheet.tsx`, `EditTaskSheet.tsx`
- Sheet. Mode selector at top: Manual | AI Text | Voice (existing). Title field autofocus; essential fields (assignee, due, priority, project) as chips/pickers; "More options" for the rest.
- AI drafts are drafts (`AI_ENGINE.md`): the person confirms every field before create.
- Sticky primary button "Create task" / "Save changes"; unsaved-changes confirm on dismiss.

## 3. Projects

### 3.1 Projects home — `features/projects/screens/ProjectsHomeScreen.tsx`
- Job: "How is this project progressing?"
- Layout: search + quick KPI summary + filter/sort sheet + status segments → `ProjectCard` on `RecordCard` (name first, owner/deadline context, aligned progress label + `%` above compact `ProgressBar`, explicit `Not set` empty-progress state when `progress == null`, trailing role-gated overflow `ActionMenuSheet`) → FAB create (if allowed).
- Data: `/workspaces/{id}/projects`, `/projects/summary`.

### 3.2 Project detail — `features/projects/screens/ProjectDetailScreen.tsx` + `features/projects/tabs/*`
- Header: name first, status + overdue indicators, owner/deadline context, compact `ProgressBar` or `Not set` empty-progress state.
- Tabs: Overview, Tasks, Discussion, Files, Milestones, People, Reports (`OverviewTab`, `StructureTab`, `DiscussionTab`, `FilesTab`, `MilestonesTab`, `PeopleTab`, `ActivityReportsTab`). Horizontal scroll tab bar, lazy-loaded; layout-matched `SkeletonBlock`/`SkeletonList` loading state.
- Overview: progress history (`Sparkline`, nullable `progress` guarded cleanly), workload bars (`/projects/{id}/workload`), milestones next 3.
- Edit via `ProjectFormSheet`; access changes and approval structure behind confirms.

## 4. Attendance and location

### 4.1 Attendance home — `features/attendance/screens/AttendanceHomeScreen.tsx`
- Job: check in/out and see today.
- First viewport: `TodayAttendanceCard` (status, live work timer, break timer, primary Check in/Check out).
- Layout: today card → this week (W9) → calendar panel (`AttendanceCalendarPanel`) → field duty (`MobileFieldDutyPanel`) when enabled → links: History, Requests, Policy.
- Rules: timers are server-anchored (`DEC-300`); verification flows (`DEC-302`) unchanged; offline punches show queued state (`DEC-301`).

### 4.2 History — `AttendanceHistoryScreen.tsx`
- Month header with `IconButton` prev/next, calendar grid (status per day: icon + colour + label), selected day detail below.

### 4.3 Requests — `AttendanceRequestsScreen.tsx`; Policy — `AttendancePolicyScreen.tsx`
- Requests: list with status tags, create via sheet. Policy: read-only grouped rows in human language.

### 4.4 Team attendance — `TeamAttendanceScreen.tsx`
- Managers. Tabs (Daily, matrix, operations, crew, field board) — existing panels. Daily summary counts (present/late/absent/leave from API) as `SegmentedProgress` + list. Filters in a `Sheet`.

### 4.5 Location — `features/location-intel/screens/MyTrackingScreen.tsx`, `TeamLocationScreen.tsx`
- My tracking: consent state, pause/resume, today's gaps; privacy copy explicit. Team: list-first; remote coordinates redacted per `DEC-294`.

## 5. HRMS — `features/hrms/screens/*` (18 screens)

- **Home** (`HrmsHomeScreen`): grouped entry rows: Self-service (My portal, Payslips, Leave, Documents, Expenses, Helpdesk, Learning & assets), Manager (Manager hub, Approvals, Shifts, Analytics), Company (Directory, Org chart, Policies, Onboarding, Performance). Show only what capabilities allow.
- **Self-service / Employee profile**: profile header (avatar, name, role, department) → sections as grouped rows; edits through correction requests (`/hrms/me/correction-requests`).
- **Leave (HRMS)**: balances (`myBalances`: available / used / pending per type) as compact stats; requests list; apply via sheet.
- **Payslips / Documents / Expenses / Helpdesk / Learning & assets / Policies / Onboarding / Performance**: list → detail pattern; files open via the document handling already implemented; amounts in tabular numerals with currency.
- **Manager hub / Approvals / Shifts / Analytics / Directory / Org chart**: manager-scoped; HR/legal mutations always via `ConfirmActionSheet` preview (existing rule); `HrmsShiftsScreen` lazy tabs (existing).
- All 18 keep the a11y props added in Graphite v2.

## 6. Leave — `features/leave/screens/*`

- **My leave** (`MyLeaveScreen`): upcoming leave first, then history; status tags; FAB "Apply leave". Balances are **not** shown here: the non-HRMS leave API does not return them (`features/leave/api.ts` note); in HRMS workspaces the HRMS leave screen shows balances.
- **Apply** (`LeaveApplyScreen`): type, dates (`CalendarPickerSheet`), reason; draft persistence (existing `leaveDraftStore`); confirm summary before submit.
- **Approvals** (`LeaveApprovalsScreen`): pending list → approve/reject with optional note; conflicts shown before decision.

## 7. Ideas and approvals

- **Ideas home** (`IdeasHomeScreen`): segmented views (All, Mine, In review, Trending), filter & sort sheet, `RecordCard`-backed `IdeaRow` leading with title + excerpt (`excerpt`/`description`), one quiet `Space · Stage` metadata line, conditional engagement signals (`voteCount > 0`, discussion `> 0`, review-needed, conversion status — omitted when absent/zero), isolated `RecordCard.footer` destination link when converted (`TaskDetail`), role-gated trailing overflow `ActionMenuSheet`, and quick capture sheet (`QuickIdeaCaptureSheet`).
- **Idea detail** (`IdeaDetailScreen`): `StatusTag` + quiet `Space · Stage` header, trailing `IconButton` menu (`capabilities`-gated), discussion tabs, AI enhance draft, explicit linked task destination card (`linkedTask` or `linkedTaskId` fallback), and safe-area action bar → `IdeaConvertScreen` (single-task `prominent` form + AI multi-task breakdown + private share confirmation).
- **Approvals inbox** (`ApprovalsInboxScreen`): visibly distinct `Needs review`, `My requests`, and `History` segments with view descriptor banner (`Waiting on your decision` / `Submitted by you` / `Past & resolved`); `ApprovalRow` on `RecordCard` leads with request title, requester + relative time, readable `Overdue` / `Escalated` / `Delegated` states, stage/decision context, distinct `"Unsent offline: <Decision> (not confirmed)"` warning pill (`outboxQueue`), and isolated overflow `ActionMenuSheet` (`Review & decide`/`Open request`, `Open linked task`, `Dismiss unsent offline note`).
- **Approval detail** (`ApprovalDetailScreen`) & `ApprovalActionSheet`: `StatusTag` + `Overdue`/`Escalated`/`Delegated` badges, distinct unsent offline `<Notice tone="warning">` + `Dismiss`, `"Server-confirmed decisions"` section, `ApprovalStageTimeline`, attachments, safe-area primary bar (`actions`-gated) opening `ApprovalActionSheet` with explicit labels, `(required)` hints, and disabled confirm until required reason/comment is entered.

## 8. Notifications — `features/notifications/screens/*`

- **Inbox** (`InboxScreen`): views All, Unread, Mentions, Important, Needs acknowledgement (existing `InboxView`); virtualised; tap opens target via `notificationTarget()`; mark read on open; swipe/long-press menu mirrors visible actions.
- **Settings** (`NotificationSettingsScreen`): grouped toggles per channel/category; disabled channels (by workspace or platform) shown as off with reason.

## 9. Calendar (no standalone screen)

There is no calendar tab or screen in mobile today. Calendar views exist inside: `AttendanceCalendarPanel`, `AttendanceHistoryScreen`, HRMS leave calendar, and pickers (`CalendarPickerSheet`, `DeadlinePicker`). A unified calendar screen (server nav id `calendar`, module `calendar`) is `PROPOSED` and needs its own spec and owner approval.

## 10. Reports, analytics, workload

- **Reports home** (`ReportsHomeScreen`): generated reports list (status, date), "Generate" → `ReportGenerateScreen` (type from `/report-builder/types`, parameters, confirm); detail (`ReportDetailScreen`) shows server-computed figures; AI summaries must cite fact-sheet items (`AI_IDEAS_REPORTS.md`).
- **Analytics** (`AnalyticsScreen`): perspective chips (Personal, Project, Department, Organization as allowed) → metrics (W1), ring (W4), distribution (W7). Only fields from the analytics schemas.
- **Workload** (`WorkloadScreen`, `WorkloadMemberScreen`): per-person bars (W16), member detail with task list.

## 11. Directory and people

- **Directory home** (`DirectoryHomeScreen`): segments People / Departments / Teams (as allowed), search, virtualised list; detail screens (`DetailScreens.tsx`) show profile header and grouped rows.
- **People admin** (`AddPeopleScreen`, `OrgChartScreen`, `OrganizationInvitationsScreen`, `PersonAdminPanel`, `StructureAdminPanels`, `InvitationManageSheet`) and **Invitations** (`InvitationsScreen`, `InviteCreateScreen`): forms in sheets, delegation ceiling enforced by server (show server reason on `403`).

## 12. Account, settings, billing

- **Account home** (`AccountHomeScreen`): profile header (avatar, name, verified identities) → grouped rows: Profile, Preferences (language, time format), Sign-in methods, Identities, Two-factor, Devices, Security events, Change password, Notifications settings, Billing (if allowed), Sign out (danger, confirm).
- **Sub-screens** (`ProfileScreen`, `PreferencesScreen`, `SignInMethodsScreen`, `IdentitiesScreen`, `TwoFactorScreen`, `DevicesScreen`, `SecurityEventsScreen`, `ChangePasswordScreen`): grouped rows + sheets; step-up auth flows unchanged.
- **Billing** (`features/billing/BillingScreen.tsx`): plan, modules, seats, invoices from API; no client price math.

## 13. AI — `features/ai/screens/*`

- **AI assistant** / **AI task creator**: input at bottom (thumb zone), drafts as cards the person confirms; usage limits shown from server; disabled features hidden (`disabledFeatures`).

## 14. Auth, onboarding and system screens

- **Auth** (`features/auth/screens/LoginScreen.tsx` / `MethodPickerScreen.tsx` alias, `components/{AuthBrandHeader,AuthVerificationPanels,PhoneInput,OtpInput}.tsx`, and fallback `screens/*`): Consolidated single-screen Graphite 2.0 sign-in experience (`DEC-340`) with compact `44×44` `AuthBrandHeader` lockup, `<Segmented>` credential switcher (`WhatsApp` | `Password` | `Email Code`, hidden when ≤ 1 credential method exists), combined Email/Mobile + Password form (with `48×48` Show/Hide eye toggle & inline `"Forgot password?"`), Google button (elevated primary when Google-only), `"Create account"` footer gated by `registrationEnabled`, and non-destructive in-place `<Sheet>` verification (`AuthVerificationSheet`: OTP + `"Edit"` destination + timers, MFA `totp` 6-digit `<OtpInput>` vs alphanumeric `recovery_code` `<TextField>`, Pre-Auth Phone Gate, Google Account Link). Preserves `authCoordinator` private tokens, `_gen` cancellation guard, fail-closed `GET /auth/providers` gating, `sessionEntryPoints.acceptAuthResponse`, and `accountFlowCoordinator` handoffs (`AGENTS.md`, ZERO backend/OTP changes).
- **Onboarding** (`OnboardingWizardScreen`): steps with progress (step x of y), skip where the server allows.
- **System** (`screens/*`: Bootstrap, Restoring, Locked, Offline, SignedOut, SessionPhoneGate): centred `ScreenState` layouts, one action each.
