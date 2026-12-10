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
- Layout: per `MOBILE_DASHBOARD_WIDGETS.md` §2: hero → needs you → today at a glance → attendance → insights (collapsed) → quick access → "More workspace tools" grouped rows (Productivity & views, Insights & operations).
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
- Job: which projects need attention.
- Layout: search + status chips → `ProjectCard` list (name, status, progress, members, due) → FAB create (if allowed).
- Data: `/workspaces/{id}/projects`, `/projects/summary`.

### 3.2 Project detail — `features/projects/screens/ProjectDetailScreen.tsx` + `features/projects/tabs/*`
- Header: name, status, progress ring (real `progress`), key dates, members.
- Tabs: Overview, Structure, Milestones, People, Discussion, Files, Activity & reports (existing tab files). Horizontal scroll tab bar, lazy-loaded.
- Overview: progress history `Sparkline` (`/projects/{id}/progress/history`), workload bars (`/projects/{id}/workload`), milestones next 3.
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

- **Ideas home** (`IdeasHomeScreen`): sort chips (Newest, Most voted, Most discussed), status filter (Converted / Not converted), list rows with vote count; quick capture sheet (`QuickIdeaCaptureSheet`).
- **Idea detail** (`IdeaDetailScreen`): idea, votes, discussion, activity; AI enhance is a draft; Convert → `IdeaConvertScreen` (prefill from server, person confirms).
- **Approvals inbox** (`ApprovalsInboxScreen`): segments by state (awaiting me first); rows show requester, type, age; badge = server count.
- **Approval detail** (`ApprovalDetailScreen`): summary, `ApprovalStageTimeline`, attachments; Approve / Reject as sticky bar; reject requires reason when the server requires it.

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

- **Auth** (`features/auth/screens/*`: MethodPicker, PhoneInput, OtpVerify, EmailInput, EmailOtpVerify, Password, Mfa, PhoneGate, AccountLink): one task per screen, `AuthBrandHeader` (existing brand mark only), primary button bottom, OTP field with auto-advance and paste, resend timer from server settings. **Do not change auth logic or OTP flows** (`AGENTS.md`).
- **Onboarding** (`OnboardingWizardScreen`): steps with progress (step x of y), skip where the server allows.
- **System** (`screens/*`: Bootstrap, Restoring, Locked, Offline, SignedOut, SessionPhoneGate): centred `ScreenState` layouts, one action each.
