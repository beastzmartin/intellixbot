# Complete Screen-by-Screen Reference — Intellix.Bot Apps

This catalog documents every verified screen, modal/bottom sheet, embedded panel, tab, and route across both frontends in the repository:

- **Part I — Mobile App (`mobile-frontend`)**: Built with React Navigation (`RootNavigator`, `AuthNavigator`, `TenantNavigator`, `AccountStackScreens`), exposing every verified screen, panel, sheet, tab, capability gate, chart, form field, and action hook (including `DEC-340` single-screen login consolidation).
- **Part II — Web App (`web-frontend`)**: All **116** Next.js App Router pages (`web-frontend/src/app/**/page.tsx`) organized across 9 domains (`11 + 10 + 12 + 5 + 7 + 6 + 18 + 28 + 19 = 116`), showing each route, primary rendered modules/tabs, controls, redirects, and RBAC gating (`DEC-337` included).

All details below are extracted directly from the current codebase (`2026-12-10`). Access to protected screens, metrics, and mutations is server-authoritative and dynamically gated by active workspace modules and role capabilities (`useCapability` on mobile; `route-access.ts` / `ModuleContext` on web).

---

## Part I — Mobile App (`mobile-frontend`)

### 1. Navigation Architecture & Persistent Chrome

#### Root Gate Stack (`RootStackParamList` — 15 States)
Implemented in `mobile-frontend/src/navigation/index.tsx` and `types.ts`:

- **Pre-tenant & Recovery**: `Bootstrap`, `Restoring` (also covers initial `'unknown'` / `'checking'` onboarding probes), `Locked`, `Offline`, `AuthFlow`, `PhoneGate`, `Onboarding`
- **Workspace Resolution**: `ShellPending`, `ScopeError`, `ChooseWorkspace`, `NoWorkspace`, `OutsideAccount`
- **Authenticated Tenant Shell**: `Tenant`, `TenantAccount`, `WorkspaceSwitcher` (`formSheet`)

> **Note**: `src/screens/SignedOutScreen.tsx` exists in source with static signed-out copy and zero actions, and is not mounted by `RootNavigator` (signed-out state mounts `AuthFlow` → `AuthNavigator`).

#### Persistent Top Chrome (`WorkspaceHeaderTitle.tsx` → `TenantRootTopBar`)
Rendered across the 5 tab root screens via `ROOT_HEADER_OPTIONS`:

- **Row 1 — Header Utilities**:
  - **Workspace Switcher Pill (`WorkspaceHeaderTitle`)**: Pressable pill showing 1-character uppercase workspace monogram + `workspaceName` + `chevron-down` icon (`WorkspaceSwitcher`). Personal/Organization workspace context is carried in `accessibilityLabel`, not visible pill badge text.
  - **Search (`TenantHeaderActions`)**: Global Search `IconButton` (rendered only when `useCapability('search.read', scope) === 'allowed'` → `Search`).
  - **Notification Bell**: `Pressable` bell with live unread `<CountBadge tone="danger" />` (opens `Inbox`).
  - **Profile / Account Avatar**: `28pt` `Avatar` pressable (opens `TenantAccount`).
- **Row 2 — `WorkspaceModuleBar` (`resolveAvailableModules`)**:
  - Horizontal `tablist` for server-enabled modules: always `Tasks`, plus optional `Attendance` and `HRMS` (via `isModuleAvailableForScope`).
  - Hidden when `modules.length <= 1`; switching updates `workspaceContext.setActiveModule(mod)` and navigates to `Tenant -> WorkspaceTab -> WorkspaceHome`.

#### Adaptive Bottom Tabs (`TenantTabParamList` — 5 Tabs)
Defined in `mobile-frontend/src/navigation/TenantNavigator.tsx` (hides tab bar when `tabs.length <= 1`; Ideas and Directory are inside `More`, not standalone tabs):

- **`WorkspaceTab` (`Home`)**: Hosts `WorkspaceHome` plus all **47** unique `ModuleStackParamList` routes from `moduleScreens()` (**48** `<Stack.Screen>` mounts).
- **`TasksTab` (`Tasks`, `tasks.read`)**: **10** routes (`TasksHome`, `TaskInbox`, `TaskArchive`, `TaskTrash`, `ChecklistReview`, `TaskTemplates`, `SavedViews`, `ViewTasks`, `TaskDetail`, `AiTaskCreator`).
- **`ApprovalsTab` (`Approvals`, `approvals.read`)**: **3** routes (`ApprovalsInbox` with live awaiting `tabBarBadge` capped at `99+`, `ApprovalDetail`, `TaskDetail`).
- **`ProjectsTab` (`Projects`, `projects.read`)**: **3** routes (`ProjectsHome`, `ProjectDetail`, `TaskDetail`).
- **`MoreTab` (`More`)**: **62** routes — `MoreHub` plus **14** More-specific routes (Ideas: `IdeasHome`, `IdeaDetail`, `IdeaConvert`; Directory & People: `DirectoryHome`, `PersonDetail`, `DepartmentDetail`, `TeamDetail`, `AddPeople`, `OrgChart`, `OrganizationInvitations`; Workspace Admin: `WorkspaceRoles`, `WorkspaceModules`, `AttendanceSettingsSummary`; `Billing`) plus all **47** `moduleScreens()`.
- **NavigatorTotals**: **126** `<Stack.Screen>` registrations (`48 + 10 + 3 + 3 + 62`) spanning **74** unique route names (`ModuleStackParamList` = **47** unique routes mounted in both `WorkspaceTabStack` and `MoreTabStack`). (`IdeasStackParamList` [5] and `DirectoryStackParamList` [7] remain in `types.ts` for screen prop typing only.)

---

### 2. System, Session & Recovery Screens (`src/screens/*`, `ShellSurfaces.tsx`)

| Screen | Source File | What It Shows & Displays | Interactive Controls & Actions |
|---|---|---|---|
| **Bootstrap** | `screens/BootstrapScreen.tsx` | White-label logo (`branding.logoUrl`), `appName`, optional `tagline`, `ActivityIndicator` while `brandingLoader.load()` & `sessionManager.bootstrap()` initialize. | Automatic transition when bootstrap resolves. |
| **Restoring** | `screens/RestoringScreen.tsx` | `branding.appName`, `"Restoring session"` live region, spinner during token validation/rotation or initial onboarding check. | Automatic transition to `Tenant`, `PhoneGate`, `Onboarding`, or `AuthFlow`. |
| **Locked** | `screens/LockedScreen.tsx` | `branding.appName`, `"App locked"` `StatusTag`, optional biometric error notice. | `"Unlock app"` (`biometricLock.unlock('Unlock to continue')`; `'invalidated'` clears local session via `endSession({revokeServer: false})`). |
| **Offline** | `screens/OfflineScreen.tsx` | `branding.appName`, warning `StatusTag` (`"No network connection"`, `"Service unavailable"`, or fallback `"Secure connection failed"` copy), connectivity detail. | `"Try again"` (`NetInfo.fetch()` + `sessionManager.restoreSession()`). |
| **SignedOut** *(unmounted)* | `screens/SignedOutScreen.tsx` | `branding.appName`, optional `tagline`, `"Sign in with your workspace account to continue."` (present in `src/screens/`; `RootNavigator` renders `AuthFlow` directly instead). | None. |
| **SessionPhoneGate** | `screens/SessionPhoneGateScreen.tsx` | Pre-session mandatory WhatsApp verification gate (`defaultCountry: 'IN'`). | `<PhoneInput>`, `"Send code"` (`POST /account/identifiers`, triggers `stepUpBroker` on 403 `REAUTH_REQUIRED`), 6-digit auto-submit `<OtpInput>`, `"Verify"`, `"Use a different number"`, `"Sign out"`. |
| **ShellPending** | `features/workspaces/screens/ShellSurfaces.tsx` | Live status (`"Switching to …"` / `"Loading your workspaces…"`) + `<SkeletonList rows={4} />`. | None. |
| **ScopeError** | `features/workspaces/screens/ShellSurfaces.tsx` | Error state (`"You’re offline"`, `"No access"`, or `"Workspace not confirmed"`) + detail message. | `"Try again"` (hidden when `'denied'`), `"Choose a workspace"`, optional `"Go back to …"`, `"Account"` (`OutsideAccount`). |
| **ChooseWorkspace** | `features/workspaces/screens/ShellSurfaces.tsx` | Grouped `WorkspaceList` (`Personal` vs `Organization`, role subtitles, unread counts `99+`, `Pinned`, `Current`, disabled reasons). | Tap workspace to switch; `"Invitations"` / `"Invitations (N)"`, `"Account"`. |
| **NoWorkspace** | `features/workspaces/screens/ShellSurfaces.tsx` | Empty workspace state (client vs invited vs zero-workspace copy). | `"Review invitations (N)"` / `"Invitations"`, `"Account security"`, `"Check again"`, `"Sign out"`. |

---

### 3. Authentication, Account Recovery & Onboarding (`AuthStack`, `LoginScreen` & `Onboarding`)

Implemented under `DEC-340` in `mobile-frontend/src/navigation/AuthNavigator.tsx`, `src/features/auth/`, and `src/features/onboarding/`:

> `AuthStackParamList` (`src/navigation/types.ts`) defines 10 typed keys and `features/auth/screens/` retains 8 fallback screen files (`PhoneInputScreen`, `OtpVerifyScreen`, `EmailInputScreen`, `EmailOtpVerifyScreen`, `PasswordScreen`, `MfaScreen`, `PhoneGateScreen`, `AccountLinkScreen`), all updated to shared Graphite components. At runtime, `AuthNavigator` mounts **2** stack routes — **`MethodPicker`** (`MethodPickerScreen`, re-exporting unified **`LoginScreen`**) and conditionally **`AccountFlow`** (`AccountFlowScreen`) — while all OTP, MFA, pre-auth Phone Gate, and Google Link steps render inside `LoginScreen` via **`AuthVerificationSheet`** (`AuthVerificationPanels.tsx` in `<Sheet tabletCentered maxWidth={440}>`).

| Screen / Sheet | Source File | Fields, UI Elements & Flows | Actions & APIs |
|---|---|---|---|
| **Login (`MethodPicker` / `LoginScreen`)** | `features/auth/screens/LoginScreen.tsx` & `MethodPickerScreen.tsx` | Compact `44×44` `AuthBrandHeader` + `maxWidth: 440` single-viewport column; `LoginSkeleton` while loading providers; `<ScreenState>` retry on provider fetch error / all-disabled state; `<Segmented>` switcher (`WhatsApp` / `Password` / `Email Code`, hidden if ≤ 1 credential method exists); WhatsApp mode (`PhoneInput` w/ `'IN'` default); Password mode (`"Email or mobile number"` + `"Password"` w/ `48×48` Show/Hide eye toggle & inline `"Forgot password?"`); Email Code mode (`"Email address"`); Google button (elevated to `primary` when Google-only); `<Notice tone="danger">` inline server errors preserving typed identifier; `"Create account"` footer gated by `registrationEnabled`. | `loadProviders`, `submitPhone`, `submitEmailPassword`, `submitEmailForOtp`, `startGoogleSignIn`, `accountFlowCoordinator.beginRegistration()`, `accountFlowCoordinator.beginRecovery()`. |
| **OTP Verify Sheet** *(in-place `<Sheet>`)* | `features/auth/components/AuthVerificationPanels.tsx` | Handles `otp-verify` & `email-otp-verify`: WhatsApp/Email badge + masked destination + `"Edit"` action (preserves entered phone/email); 6-box `<OtpInput>` (auto-submit on 6th digit, danger border + `useReducedMotion()` shake on error); `<Notice tone="danger">`; live `otpExpiresAt` (`monoSm`) + `resendAvailableAt` countdowns. | `submitOtp`, `submitEmailOtp`, `resendOtp`, `goBack` (`Edit` / close). |
| **MFA Sheet** *(in-place `<Sheet>`)* | `features/auth/components/AuthVerificationPanels.tsx` | Handles `mfa-verify`: Shield header + `<Segmented>` (`Authenticator App` w/ 6-digit `<OtpInput>` vs `Recovery Code` w/ alphanumeric `<TextField autoCapitalize="characters" placeholder="XXXX-XXXX" />`), inline `<Notice tone="danger">`. | `submitMfa` (`Verify`), `goBack` (`Cancel sign in`). |
| **Pre-Auth Phone Gate Sheet** *(in-place `<Sheet>`)* | `features/auth/components/AuthVerificationPanels.tsx` | Handles `phone-gate-sending` (skeleton + spinner, `"Send code again"` on failure) and `phone-gate-verify` (WhatsApp badge + masked number + 6-box `<OtpInput>` + timers). | `submitPhoneGateOtp`, `resendOtp`, `goBack` (`Cancel sign in`). |
| **Google Account Link Sheet** *(in-place `<Sheet>`)* | `features/auth/components/AuthVerificationPanels.tsx` | Handles `link-consent` (`maskedExistingIdentifier` notice) and `link-verify` (Password `<TextField>` w/ eye toggle OR 6-box OTP depending on `linkChallengeDisplay.requiredProof` + resend timer). | `beginLinkVerification` (`Continue to verify`), `submitLinkProof` (`Confirm & link`), `resendOtp`, `goBack` (`Cancel sign in`). |
| **AccountFlow** | `features/auth/accountFlows/AccountFlowScreen.tsx` | Pre-session modal stack screen for `register`, `activate` (invited users), and `recover` (forgot password): `Full name`, `Email`, `PhoneInput`, `Password` w/ eye toggle, Terms & Privacy `ToggleRow` + external links, OTP step, recovery-code toggle (`characters`), `New password`, `Confirm new password`. | `submitEmailRegistration`, `submitPhoneRegistration`, `submitRegistrationName`, `startActivationCode`, `submitActivationCode`, `submitRecoveryIdentifier`, `submitRecoveryCode`, `submitNewPassword`. |
| **OnboardingWizard** *(RootStack `Onboarding`)* | `features/onboarding/screens/OnboardingWizardScreen.tsx` | Resumable server-driven setup (`WELCOME`, `WORKSPACE` incl. `JOIN`, `BUSINESS`, `PROFILE`, `TEAM`, `FIRST_ACTION`): `Your name`, `Time zone`, `Workspace name`, `Join <workspace>`, `Business name`, `Industry (optional)`, `Team size` chips, `Create a` (`Task` / `Project`) + `Title`. | `Save and continue` / `Continue`, `Skip for now`, `Back`, `Try again`, `Sign out` (`loadWizard`, `submitStep`, `skipStep`, `goBackTo`, `saveDraft`). (Post-onboarding checklist lives on Home via `ChecklistCard.tsx`.) |

---

### 4. Home Dashboard & Daily Workspace Tools

| Screen / Component | Source File | Capabilities & Data Shown | Controls, Charts & Actions |
|---|---|---|---|
| **WorkspaceHome** | `features/workspaces/screens/WorkspaceHomeScreen.tsx` | Renders `HomeDashboard` + `middleSlot` (`AnnouncementsCard`, onboarding `ChecklistCard`, compact `ActionCenterPanel`, module-adaptive Quick access tiles changing by `activeModule` [`tasks` / `attendance` / `hrms`], `All tools` link to `MoreHub`). | Capability-gated quick tiles across `tasks.read`, `projects.read`, `approvals.read`, `attendance.view`/`.team`, `leave.view`, `hrms.*`, `ideas.read`, `directory.*`. |
| **HomeDashboard** | `features/dashboards/components/HomeDashboard.tsx` | Signature Graphite Hero (`HeroMetricCard` + `HeroProgressRing`), `SyncNotice`, ordered customizable sections (`Today at a glance` [Owned or assigned, Completed, Due today, Overdue, segmented `ProgressBar` Done/Open/Overdue, Active projects, Tracked today], `Today's attendance` compact card, `Needs you` `middleSlot`, collapsible `More dashboard insights` [Upcoming tasks, Pending approvals, Team task summary `SemiGauge`, Team workload bars, Department overview, Team attendance today, Recent activity `Timeline`, custom `DashboardWidget` charts]). | `"Customize home"` bottom sheet (visibility/order, `Reset to default`), `Open tasks`, `Open approvals`, `Analytics`, `Command Center`, `Open attendance`. |
| **MyWork** | `features/daily/screens/MyWorkScreen.tsx` | Personal daily agenda via `loadMyWork`. | Tap rows to open `TaskDetail`, overdue items, or approvals. |
| **Dashboard (Custom)** | `features/dashboards/screens/DashboardScreen.tsx` | Custom workspace dashboard rendering `DashboardWidget` charts (`BarChart`, `LineChart`, `DonutChart`, `ProgressBar`) & KPI counters (`Tasks`, `Completed`, `Pending`, `Overdue`, `Active projects`, `Approvals waiting`). | `Edit layout`, `Add widget` sheet, `Remove`, `Save layout`, `Reset`, `Open approvals`. |
| **Search** | `features/search/screens/SearchScreen.tsx` | Global search (`search.read`) showing `Recent` searches and grouped entity results (tasks, projects, people, files). | `SearchField`, `Clear recent searches`, tap result to deep-link. |
| **ActivityFeed** | `features/activity/screens/ActivityFeedScreen.tsx` | Workspace audit stream + Insights panel, `Search activity`, filter sheet, `loadMore` pagination. | `Export CSV`, tap item to open `TaskDetail` / entity. |
| **SavedViews / ViewTasks** | `features/views/screens/SavedViewsScreens.tsx` | Lists `Your views` & `Ready-made` presets (`views.manage`, `loadViews`, `loadPreset`) + `ViewTasks` filtered task screen. | `New view`, `Name` input, `Save`, `updateView`, `deleteView`. |

---

### 5. Tasks Ecosystem (`TasksStack` + Detail Panels + Sheets)

#### Task Lists, Board & Specialized Queues

| Screen / View | Source File | Capability Gate | What It Shows & Interactive Actions |
|---|---|---|---|
| **TasksHome** | `features/tasks/views/TasksHomeScreen.tsx` (+ `workspace/TaskListView.tsx`, `workspace/BoardView.tsx`, `workspace/sheets.tsx`) | `tasks.read` | Top tabs (`All Tasks`, `My Tasks`, `Created by Me`), debounced `SearchField`, active filter `Chip`s, List (`Overdue`, `Today`, `Upcoming`, `Unscheduled`, `Completed`) / Kanban `BoardView`, persistent `loadViewPrefs`, FAB (`New task`), `View & more options` sheet (`Create with AI or voice`, `Inbox`, `Saved views`, `Templates`, `Checklist reviews`, `Archive`, `Trash`, `Select several tasks`, `Refresh tasks`), `FilterSheet`, `QuickActionsSheet`, `BulkActionBar`. |
| **BulkSelection** | `features/tasks/views/BulkSelection.tsx` | `tasks.bulk` + action caps | Floating multi-select bar: `All`, `Done`, `Complete`, `Archive`, `Unarchive`, `Trash`, `Assign`, `Label`, `Move`. |
| **TaskInbox** | `features/tasks/views/InboxView.tsx` | `tasks.inbox` | Unfiled task capture queue (`fetchInboxTasks`); `Capture`, bulk `Select`. |
| **TaskArchive** | `features/tasks/views/ArchiveView.tsx` | `tasks.archiveView` | Archived tasks (`fetchArchivedTasks`) with bulk `Select` & restore actions. |
| **TaskTrash** | `features/tasks/views/TrashView.tsx` | `tasks.trashView` | Soft-deleted tasks (`fetchTrashedTasks`) with `Restore` action. |
| **ChecklistReview** | `features/tasks/views/ChecklistReviewScreen.tsx` | `checklist.reviewQueue` | Queue of checklist items awaiting review (`fetchChecklistReviewQueue`), `Search items`, inline `ChecklistItemPanel` approve/reject controls. |
| **TaskTemplates** | `features/tasks/views/TaskTemplatesScreen.tsx` | `templates.read` / `.create` / `.update` / `.delete` | Reusable task templates (`fetchTemplates`); `New template`, `Create template`, `Save`, `Rename`, `Delete`. |

#### Task Detail (`features/tasks/detail/TaskDetailScreen.tsx` + Modular Panels)
- **Header & Meta**: Back navigation, project/list breadcrumb, title, status/priority pills, due date, `AssigneeSheet`, `LabelManagerSheet`, expandable secondary metadata (`Start date`, `List`, `Creator`, `Owner`, `Estimate`), sticky bottom action (`Complete task` → `CompletionSheet`, or `Reopen task`, `Unarchive`, `Restore from trash`).
- **More Task Actions**: `Edit task` (`EditTaskSheet`), `Duplicate`, `Move under another task`, `Make a top-level task`, `Archive`, `Move to trash`, `Refresh`.
- **4 Independent Tabs (`Segmented`)**:
  1. **`Details`**: Description + primary modular panels (`SubtasksSection.tsx`, `ChecklistsSection.tsx` + `ChecklistItemPanel.tsx`, `LocationPanel.tsx` GPS/Directions/exception/supervisor approve-reject, `ProofPanel.tsx`, `TaskApprovalSection.tsx`), plus collapsible `<MoreOptionsToggle label="More task panels">` containing `DependenciesSection.tsx` / `RelationsSection.tsx`, `CustomFieldsSection.tsx`, `TimeTrackingSection.tsx`, and `ScheduleSection.tsx` (`RecurrenceCard`, `RemindersCard`).
  2. **`Comments` (`CommentsTab.tsx`)**: Thread replies, `48pt` reactions, `VoiceNoteBubble` audio attachment/playback, edit/delete comments.
  3. **`Files` (`FilesTab.tsx`)**: Upload from device, `LinkAssetSheet` (`File id`, `Find file`, `Attach to task`), text preview (`PreviewSheet`), `Remove file?`.
  4. **`Activity` (`ActivityAndWatchers.tsx`)**: Task audit history + `WatchersPanel` (`Manage` sheet).

#### Task Creation & Editing Sheets
- **`CreateTaskSheet` (`features/tasks/editor/CreateTaskSheet.tsx`)**: `Manual` / `AI text` / `Voice` modes; `Title`, `Description`, `Project`, `List`, `Assignees`, `DeadlinePicker`, `Priority`, collapsible `AdvancedCreateSections`, Templates sheet, offline draft persistence (`Clear this draft`).
- **`EditTaskSheet` (`features/tasks/editor/EditTaskSheet.tsx`)**: Diff-based field editing with HTTP `409` optimistic conflict resolution UI (`Discard my changes and use the latest version` vs `Apply my changes to the latest version, then review`) and offline outbox save.

---

### 6. Projects & Portfolio (`ProjectsStack` / `ModuleStack`)

| Screen / Tab | Source File | What It Shows & Controls |
|---|---|---|
| **ProjectsHome** | `features/projects/screens/ProjectsHomeScreen.tsx` | Counters (`Active`, `Overdue`, `Due soon`, `Completed`), `Search projects`, project rows w/ `ProgressBar`, Filter & sort sheet, `New project` (`ProjectFormSheet`: Name, Description, Key prefix, Start date, Due date, template). |
| **ProjectDetail** | `features/projects/screens/ProjectDetailScreen.tsx` | Header + **7** horizontal tabs (`projects.read`): |
| ↳ `Overview` | `features/projects/tabs/OverviewTab.tsx` | Metric grid (`Open tasks`, `Overdue`, `Done`, `Milestones`), `DonutChart` & `ProgressBar`, manual Progress `%` & Note, `Save progress`, Project settings & preferences sheet, `Edit`, `Archive this project?`, delete impact check. |
| ↳ `Tasks` | `features/projects/tabs/StructureTab.tsx` | Project Folders, Task Lists & Task Groups (`New folder`, `New list`, `New task group`, `Add task to this list`). |
| ↳ `Discussion` | `features/projects/tabs/DiscussionTab.tsx` | Project comment thread (`Save`, `Edit`, `Delete comment?`, `Discard`). |
| ↳ `Files` | `features/projects/tabs/FilesTab.tsx` | Versioned file repository (`New version`, `Open`, `Describe`, `Delete`, `Upload a file`). |
| ↳ `Milestones` | `features/projects/tabs/MilestonesTab.tsx` | Milestones list w/ Target date, `ProgressBar`, reorder (`Up`/`Down`), `Depends on…`, `Add tasks`, `New milestone`, `Delete`. |
| ↳ `People` | `features/projects/tabs/PeopleTab.tsx` | Members & departments (`Add people`, `Assign`, `Remove & hand over tasks`, approval structure & member history). |
| ↳ `Reports` *(key `activity`)* | `features/projects/tabs/ActivityReportsTab.tsx` | `Completion`, `Overdue`, `Tasks`, `Hours tracked`, `BarChart` & `ProgressBar` activity/workload breakdowns (`projects.activity`). |

---

### 7. Approvals Workflow (`ApprovalsStack`)

| Screen / Sheet | Source File | What It Shows & Controls |
|---|---|---|
| **ApprovalsInbox** | `features/approvals/screens/ApprovalsInboxScreen.tsx` & `logic.ts` | `<Segmented>` (`Needs review [count]`, `My requests`, `History`) + filterable queues (`Approved by me`, `Changes requested`, `Rejected`, `Overdue`, `Escalated`, `Delegated`, plus `Blocked` / `All requests` for managers), `Search title, task ID or person`, `InboxFilterSheet`, unsent offline approval notices (`Dismiss`), optional HRMS Approvals shortcut. |
| **ApprovalDetail** | `features/approvals/screens/ApprovalDetailScreen.tsx` | Proposed change, Description, Details, Linked task (opens `TaskDetail`), Submitted work, Attachments, Review levels (`ApprovalStageTimeline`), Decisions, Comments, History, dynamic primary action footer + `More actions` sheet. |
| **ApprovalActionSheet** | `features/approvals/components/ApprovalActionSheet.tsx` | Idempotent (`submissionVersion` + step-up MFA) dialog supporting all **13** server actions (`Approve`, `Request changes`, `Reject`, `Request proof`, `Delegate`, `Reassign`, `Escalate`, `Override and approve`, `Submit again`, `Withdraw`, `Cancel request`, `Look for approvers again`, `Run failed actions again`). |

---

### 8. Ideas & Innovation (`MoreTabStack`)

| Screen / Sheet | Source File | What It Shows & Controls |
|---|---|---|
| **IdeasHome** | `features/ideas/screens/IdeasHomeScreen.tsx` | `Search ideas`, active filter chips, spaces selector (`All`, `Sketchpad`, `Open floor`, `Team room`), Filter & sort sheet (Archive state, stages, priority, conversion status, 7 sort modes), `New idea` (`ideas.create`). |
| **QuickIdeaCaptureSheet** | `features/ideas/components/QuickIdeaCaptureSheet.tsx` | `What` / `Write or speak your idea...` / tags, `Save offline draft`, `Save idea`, `Enhance with AI` (`ai.ideas`). |
| **IdeaDetail** | `features/ideas/screens/IdeaDetailScreen.tsx` | Description, stage badge, `Vote · N` / `Voted · N`, `Voters` modal, `Follow` / `Following`, conversion state notice, linked task, attachments, review history, Discussion `<Segmented>` (`Comments [N]` vs `Suggestions [N]`), collapsible `Activity` (`Show`/`Hide`), bottom bar (`Approve` / `Request changes` / `Reject` or `Submit for review` / `Convert to task`), plus `IdeaSheets.tsx` & `IdeaAiEnhanceSheet.tsx`. |
| **IdeaConvert** | `features/ideas/screens/IdeaConvertScreen.tsx` | Pre-filled task conversion (`ideas.promote`): `Task title`, `Description`, Target project sheet, `Convert into 1 task` or `Break into multiple tasks with AI` (`ai.tasks`). |

---

### 9. Intellix AI & Voice (`ModuleStack` / `TasksStack`)

| Screen / Component | Source File | Capabilities | What It Shows & Interactive Controls |
|---|---|---|---|
| **AiAssistant** | `features/ai/screens/AiAssistantScreen.tsx` | `ai.read`, `ai.use`, `ai.tasks` | Prompt box (`Enter prompt or text...`), target language input, modes (`runAiGenerate`, `runAiSummarize`, `runAiRewrite`, `runAiTranslate`), `Run AI assistant`, AI usage & credits sheet (`fetchWorkspaceAiBilling`), shortcut to `AiTaskCreator`. |
| **AiTaskCreator** | `features/ai/screens/AiTaskCreatorScreen.tsx` | `ai.tasks` | Prompt box + `VoiceCaptureBar` (`Pause`, `Resume`, `Stop`, `Cancel`, `Transcribe`, `Discard`, hardware capability check `fetchVoiceCapabilities`), `+ Manual draft`, editable `AiDraftCard` list, `Save offline`, idempotent batch creation (`Retry failed`), `Check on server`. |
| **AiTextActionMenu** | `features/ai/components/AiTextActionMenu.tsx` | `ai.use` | Contextual sheet (`Review AI suggestion`) offering `Rewrite` / `Summarize` / `Translate` inline on text inputs (`Regenerate`, `Apply to field`). |

---

### 10. Attendance, Field Duty & Operations (`ModuleStack`)

| Screen / Panel | Source File | What It Shows, Tabs & Interactive Controls |
|---|---|---|
| **AttendanceHome** | `features/attendance/screens/AttendanceHomeScreen.tsx` | Workspace clock + timezone + work mode, Signature Graphite `TodayAttendanceCard` (`hero`), conditional `MobileFieldDutyPanel`, Quick Actions grid (`Calendar`, `Requests`, `My Policy`, `Shifts`, `Leave`, `Team Hub`), Today's Shift / Holiday / Open Exceptions, Monthly Summary (`MetricGrid`, `LineChart`, policy `ProgressBar` allowances, Comp-Off tags), Verification Appeals (`Submit appeal`), Privacy & trusted devices sheet (`Revoke`, `Register this device`). |
| **TodayAttendanceCard** | `features/attendance/components/TodayAttendanceCard.tsx` | Server-anchored live `monoMetric` work/break timer, status badge (`Checked in`, `On break`, `Checked out`, `Not checked in`), work mode (`On site`, `Hybrid`, `Remote`, `Field duty`), AND/OR Verification checklist (GPS coordinates, Live Selfie/Liveness + fallback explanation, Office QR, Trusted Device & Network), break type sheet, Pending Sync Queue sheet (`Sync all queued punches now`, `Retry sync`, `Regularize`, `Discard`), stripped client-only payload whitelist (`pickPunchRequestBody`). |
| **AttendanceHistory** | `features/attendance/screens/AttendanceHistoryScreen.tsx` & `AttendanceCalendarPanel.tsx` | `<Segmented>` (`Calendar` / `Punch log` / `Corrections (N)`); Calendar `<Segmented>` (`Monthly` / `Weekly`), 6 display modes (`Status`, `Work hours`, `Late & OT`, `Verification`, `Shift & leave`, `Work mode`), status filters (`All days`, `Present`, `Late`, `Absent`, `On leave`, `Missing punch`), `Exceptions only` toggle. |
| **AttendanceRequests** | `features/attendance/screens/AttendanceRequestsScreen.tsx` | `<Segmented>` (`My requests (N)` / `New request`); status filter chips (`ALL`, `PENDING`, `CHANGES REQUESTED`, `APPROVED`, `REJECTED`); 7 request types (`Regularize`, `Time fix`, `Dispute`, `Overtime`, `Comp-Off`, `Work mode`, `Shift swap` coworker picker), 8 dispute categories, 4 work modes, comment threads, `Resubmit request`, `Withdraw request?`. |
| **AttendancePolicy** | `features/attendance/screens/AttendancePolicyScreen.tsx` | Read-only policy summary: check-in/out rules, verification requirements, privacy/consent, monthly `ProgressBar` allowances, `Open Attendance Request Center`. |
| **TeamAttendance** | `features/attendance/screens/TeamAttendanceScreen.tsx` (+ sub-panels) | Manager Command Center (`Working now`, `On break`, `Late`, `Rate`, `Present`, `On leave`, `Absent`), 5 view chips (`Daily`, `Matrix` via `TeamMatrixPanel`, `Approvals` via `MobileOperationsInboxPanel` [`Inbox (N)` / `Missing (N)` / `History`], `Crew` via `MobileSupervisorCrewPanel`, `Field` via `MobileTeamFieldBoardPanel`), status/live-state/review filters. |
| **MobileFieldDutyPanel** | `features/attendance/components/MobileFieldDutyPanel.tsx` | Work-state switcher (`Office`, `Field duty`, `Travelling`, `Waiting`, `WFH / Remote`), `Start Travel`, `Check in Site`, `Complete Visit`, temporary site authorization form (`Latitude`, `Longitude`, `Radius`), `Submit Correction`, Authorized Sites & Daily Field Timeline sheets. |

---

### 11. Leave & Location Intelligence (`ModuleStack`)

| Screen | Source File | Capability Gate | What It Shows & Interactive Controls |
|---|---|---|---|
| **Leave (`MyLeave`)** | `features/leave/screens/MyLeaveScreen.tsx` | `leave.view` / `hrms.leave` | Delegates directly to `HrmsLeaveScreen` when `hrms.leave === 'allowed'`; otherwise renders `Upcoming` approved leave, `Requests` list, `Apply for leave`, `Cancel request`. |
| **LeaveApply** | `features/leave/screens/LeaveApplyScreen.tsx` | `leave.create` | Leave type picker, `Start date`, `End date`, `Reason (optional)`, draft auto-save (`loadLeaveDraft` / `saveLeaveDraft`), submit. |
| **LeaveApprovals** | `features/leave/screens/LeaveApprovalsScreen.tsx` | `leave.approve` / `.reject` | Pending team leave requests (`fetchLeaveRequests`) with `Approve` & `Reject`. |
| **MyTracking** | `features/location-intel/screens/MyTrackingScreen.tsx` | `locationIntel.self` | `<Segmented>` range selector (`Today` / `7 days`), timeline & gap explanation reasons (`No GPS`, `No signal`, `Phone off`, `Permission off`, `Other`). |
| **TeamLocation** | `features/location-intel/screens/TeamLocationScreen.tsx` | `locationIntel.live` | `Search member or department...`, live field telemetry list (`fetchLive`). |

---

### 12. HRMS Enterprise Suite (All 18 Mobile Screens, `ModuleStack`)

Every HRMS screen checks workspace module access (`hrms.view`, `isModuleAvailableForScope`) and subscription state (`fetchHrmsStatus`), falling back cleanly on personal or disabled scopes (`DEC-337`):

| Screen | Source File | Capability Gate(s) | What It Shows & Controls |
|---|---|---|---|
| **HrmsHome** | `features/hrms/screens/HrmsHomeScreen.tsx` | `hrms.view` + child caps | Subscription notice, Quick actions (`Apply leave`, `My payslips`, `My shifts`, `Submit expense`), Workforce summary KPIs, Daily & self-service, People & growth, collapsible More HR tools & compliance (w/ expiring document count), Headcount by department. |
| **HrmsSelfService** | `features/hrms/screens/HrmsSelfServiceScreen.tsx` | `hrms.selfService` | Personal HR portal: action counters (`Policies`, `Docs to ack`, `Reviews`, `Trainings`), attendance summary (`Payable / LOP`, `Worked hrs`, `Approved OT`, `Comp-Off`), Compensation & payslips, Fiscal tax declaration `<Segmented>` (`New regime` / `Old regime` + `Section 80C`), 5 profile correction request fields. |
| **HrmsDirectory** | `features/hrms/screens/HrmsDirectoryScreen.tsx` | `hrms.directory` | Search name/ID/designation, Graphite paginated list routing to `HrmsEmployeeProfile`. |
| **HrmsEmployeeProfile** | `features/hrms/screens/HrmsEmployeeProfileScreen.tsx` | `hrms.directory` + `hrms.confidential` | Employment metadata, 30-day Attendance & shift summary, Comp-Off FIFO & advisory task utilization, Reveal encrypted bank/ID confirmation sheet, employee documents + Acknowledge sheet. |
| **HrmsLeave** | `features/hrms/screens/HrmsLeaveScreen.tsx` | `hrms.leave` / `.leaveApply` / `.leaveApprove` | Leave balances, Comp-Off FIFO ledger & conflict detector, requests list, Apply for leave sheet, `Withdraw leave request`, manager `Approve` / `Reject`. |
| **HrmsShifts** | `features/hrms/screens/HrmsShiftsScreen.tsx` | `hrms.shifts` / `.shiftsManage` / `.workforce*` | Top chips (`Schedule` / `Requests` / `Holidays` + `More tools` `ActionMenuSheet`: `Open & emergency shifts`, `My availability & preferences`, `Team coverage & conflicts`), `<Segmented>` (`Weekly view` / `Monthly view`), Holiday filters (`All` / `Public` / `Optional`), 6 schedule request types (`WFH / Remote`, `On-Duty`, `Swap Shift`, `Replacement`, `Overtime`, `Regularize`). |
| **HrmsPayslips** | `features/hrms/screens/HrmsPayslipsScreen.tsx` | `hrms.payslipsSelf` | Payslips KPIs, published payslips list + itemized drill-down (`fetchHrmsPayslipDetail`: earnings, deductions, net payout). |
| **HrmsExpenses** | `features/hrms/screens/HrmsExpensesScreen.tsx` | `hrms.expensesApply` / `.expensesApprove` / `.payroll` | Claims KPIs, Submit expense claim modal, Salary advances & loans, approver Approve / Reject modal. |
| **HrmsOrgChart** | `features/hrms/screens/HrmsOrgChartScreen.tsx` | `hrms.org` | Hierarchical reporting tree (`fetchHrmsOrgChart`) opening `HrmsEmployeeProfile`. |
| **HrmsPerformance** | `features/hrms/screens/HrmsPerformanceScreen.tsx` | `hrms.performance` | Active goals & reviews summary, OKRs progress list, Final rating & review acknowledgment. |
| **HrmsLearningAssets** | `features/hrms/screens/HrmsLearningAssetsScreen.tsx` | `hrms.learning`, `hrms.assets` | Training enrollments (`Mark complete`) & company hardware custody (`Acknowledge`). |
| **HrmsOnboarding** | `features/hrms/screens/HrmsOnboardingScreen.tsx` | `hrms.onboarding` | Sync mode banner, active onboarding plans & checklist steps (`Mark complete` / `Mark pending`). |
| **HrmsDocuments** | `features/hrms/screens/HrmsDocumentsScreen.tsx` | `hrms.documents` | Employee documents (`Category`, `Version`, `Expiry date`, `Needs review` / `On file`), preview sheet + `Acknowledge`. |
| **HrmsPolicies** | `features/hrms/screens/HrmsPoliciesScreen.tsx` | `hrms.policies` | Workforce policy list (`Category`, `Scope`, `Effective date`), full policy sheet + `I have read and acknowledge`. |
| **HrmsHelpdesk** | `features/hrms/screens/HrmsHelpdeskScreen.tsx` | `hrms.helpdesk` / `.grievancesSubmit` / `.offboarding` | Service tickets + New HR support ticket sheet, Confidential grievance intake sheet, offboarding checklist status. |
| **HrmsApprovals** | `features/hrms/screens/HrmsApprovalsScreen.tsx` | `hrms.leaveApprove` / `.workforceApprove` | Combined manager approval queue for HRMS leave & workforce requests (`Approve`, `Reject`). |
| **HrmsManagerHub** | `features/hrms/screens/HrmsManagerHubScreen.tsx` | `hrms.managerHub` | Team KPIs (`Team size`, `Present`, `On leave`, `Remote / On-duty`), Search member/code/role, direct reports roster, Request team transfer sheet. |
| **HrmsAnalytics** | `features/hrms/screens/HrmsAnalyticsScreen.tsx` | `hrms.analytics` | Executive KPIs, Attendance & leave metrics, Payroll cost governance, Headcount by department `<BarChart>`, advisory Task utilization. |

---

### 13. Reports, Analytics & Workload (`ModuleStack`)

| Screen | Source File | What It Shows & Controls |
|---|---|---|
| **Reports** | `features/reports/screens/ReportsHomeScreen.tsx` | Report templates (`fetchReportTypes`, `reports.create`) & Recent reports (`fetchRecentReports`, `reports.access`). |
| **ReportGenerate** | `features/reports/screens/ReportGenerateScreen.tsx` | Date range (`From`, `To`), dynamic columns (`fetchReportColumns`), settings, idempotent `Generate`. |
| **ReportDetail** | `features/reports/screens/ReportDetailScreen.tsx` | Live status poller, paginated dataset rows (`Previous` / `Next`), `Share CSV`, AI report insights (`fetchReportAiContext`, `ai.use`), `Retry`. |
| **Analytics** | `features/analytics/screens/AnalyticsScreen.tsx` | Scope `<Segmented>` (`Personal`, `Project` [`analytics.read && dashboard.read`], `Team` [route key `'department'`, `analytics.departments && dashboard.read && !scope.isPersonal`], `Organization` [`analytics.read && hasOrg`]), date range `<Segmented>` (`Today`, `This week`, `This month`, `Custom`), SVG charts (`LineChart`, `DonutChart`, `BarChart`). |
| **Workload** | `features/workload/screens/WorkloadScreen.tsx` | Search people, capacity utilization list w/ `ProgressBar` per member (`dashboard.read` / `workload.read`). |
| **WorkloadMember** | `features/workload/screens/WorkloadMemberScreen.tsx` | Member breakdown (`Open tasks`, `Overdue`, `Estimated`, `Utilisation`) + task `Reassign` (`tasks.assign`). |

---

### 14. Directory, People, Invitations & Workspace Admin (`MoreTabStack` / `ModuleStack`)

| Screen / Panel | Source File | What It Shows & Controls |
|---|---|---|
| **MoreHub** | `features/workspaces/screens/MoreHubScreen.tsx` & `moreHub.ts` | Search tools & settings (`SearchField`) + active-module-prioritized capability-gated groups (`Tasks tools`, `Productivity`, `Attendance, leave & field`, `People & HR`, `Dashboards & reports`, `Workspace administration`, `Account & notifications`). |
| **DirectoryHome** | `features/directory/screens/DirectoryHomeScreen.tsx` | Directory across `People`, `Departments`, and `Teams` (`Add people`, `Org chart`, `Organization invitations`). |
| **Person / Dept / Team Detail** | `DetailScreens.tsx`, `PersonAdminPanel.tsx`, `StructureAdminPanels.tsx` | `PersonDetail`: Profile, Departments, Projects, admin editor (`Primary department`, `Designation`, `Access ends on`, pending contact, share invite). `DepartmentDetail` & `TeamDetail`: Sub-departments, Members, Tasks, Open, Overdue, Completion, Positions, `Manage member`, `Add member`. |
| **AddPeople** | `features/people/screens/AddPeopleScreen.tsx` | Add single person (`Email`, `Full name`, `Designation`, role/preset) or bulk paste CSV (`people.add`, `people.import`), `Check` identity, `Create accounts`. |
| **OrgChart** | `features/directory/screens/OrgChartScreen.tsx` | Department & reporting chart (`hierarchy.read`, `loadOrgChart`, `loadDepartmentStats`). |
| **Invitations / InviteCreate / Manage** | `InvitationsScreen.tsx`, `InviteCreateScreen.tsx`, `InvitationManageSheet.tsx` | Received & sent invitations (`Accept`, `Decline`, `Resend`, `Manage`, `Revoke?`), 3-step `InviteCreate` (`Who`, `Access`, `Review` → `Send invitation`), `InvitationManageSheet` (`Save changes`, `Extend`). |
| **OrganizationInvitations** | `features/directory/screens/OrganizationInvitationsScreen.tsx` | Organization-level invites (`Full name`, `Email or mobile`, `Invite to organization`, `invitations.organization`). |
| **WorkspaceRoles / Modules / AttendanceSettings** | `features/workspaces/screens/WorkspaceAdminScreens.tsx` | Read-only admin viewers (`roles.read`, `settings.workspace`, `attendance.manage`) with `"Managed on the web"` notices. |
| **WorkspaceSwitcherSheet** | `features/workspaces/screens/WorkspaceSwitcherSheet.tsx` | Modal `WorkspaceList` + Search + `Organize` (pin/reorder) + `Done`. |

---

### 15. Notifications, Account, Security, Preferences & Billing

#### Notifications (`ModuleStack` & `AccountStack`)
- **`InboxScreen.tsx`**: Views (`Unread`, `All`, `Mentions`, `Important`, `Needs acknowledgement`, `Archived`), unread dot & deep-link, `Acknowledge`, `Snooze until…` / `Remove snooze`, Filter sheet, `Mark all as read?`, `Show more`.
- **`NotificationSettingsScreen.tsx`**: Push toggle/OS settings, notification categories, Quiet hours (`Save quiet hours` + time zone sheet), external channels, product announcements, registered push devices (`Remove`).

#### Account Stack (`AccountStackParamList` — 12 Routes, Mounted as `OutsideAccount` & `TenantAccount`)
*(Note: `Billing` is also in `MoreTabStack` for Business workspaces; `NotificationSettings` is also in `ModuleStack`; `ReceivedInvitations` renders `<InvitationsScreen initialTab="received" />`.)*

| Screen / Sheet | Source File | What It Shows & Controls |
|---|---|---|
| **AccountHome (`AccountSecurity`)** | `features/account/screens/AccountHomeScreen.tsx` | Identity summary, `Billing` (when `billing.read`), `Profile`, `Preferences`, `Notification settings`, `Received invitations`, `Email and phone`, `Ways to sign in`, `Change password`, `Two-factor authentication`, `Devices`, `Security events`, `Sign out of this device?`. |
| **Profile** | `features/account/screens/ProfileScreen.tsx` | `Avatar` + `Change photo`, `Full name`, `Save`, `Discard changes?`. |
| **Preferences** | `features/account/screens/PreferencesScreen.tsx` | Appearance (`Light (White)`, `Dark`, `Match device`), Time format (`12h` / `24h`), `Notification settings` link. |
| **Identities & IdentifierSheet** | `IdentitiesScreen.tsx`, `IdentifierSheet.tsx` | Connected emails & phones; `IdentifierSheet` adds/verifies new email (`Send code`, `Verify`, `Move it to this account`). |
| **SignInMethods** | `features/account/screens/SignInMethodsScreen.tsx` | `Password`, `Ways to sign in`, `Connected accounts` (Google, etc.). |
| **ChangePassword** | `features/account/screens/ChangePasswordScreen.tsx` | Requirements, `Current password`, `New password`, `Confirm new password`, `Done`. |
| **TwoFactor** | `features/account/screens/TwoFactorScreen.tsx` | TOTP authenticator setup (`Open in authenticator app`, `Code from the app`, `Turn on`, `Start again with a new key`), backup recovery codes (`I’ve saved them`, `Create new recovery codes`), `Turn off two-factor authentication`. |
| **Devices** | `features/account/screens/DevicesScreen.tsx` | Current & active sessions list, `revokeSession`, `revokeOtherSessions`. |
| **SecurityEvents** | `features/account/screens/SecurityEventsScreen.tsx` | Account security audit timeline (`Show more`). |
| **ReceivedInvitations** | `features/invitations/screens/InvitationsScreen.tsx` | Received cross-workspace invitation acceptance/decline view. |
| **NotificationSettings** | `features/notifications/screens/NotificationSettingsScreen.tsx` | Shared notification preference screen inside Account stack. |
| **Billing** | `features/billing/BillingScreen.tsx` | `billing.read` gated: Plan, Subscription, Waiting for payment alerts, Modules & seats, Limits & usage, Included features, Wallet, AI credits (`fetchWorkspaceAiBilling`), Invoices. |

---

## Part II — Web App (`web-frontend` — 116 Next.js Pages)

Located under `web-frontend/src/app/**/page.tsx` (`11 + 10 + 12 + 5 + 7 + 6 + 18 + 28 + 19 = 116`). Authenticated routes enforce workspace module & permission access via `route-access.ts` (`RouteAccessGate`) and render the global `ImpersonationBanner` (`layout.tsx`) during active Super Admin impersonation sessions.

### 1. Public & Marketing Portal (11 Pages)
- `/` (`(public)/page.tsx`) — Product landing page (`How to start`, `Create account`, `See pricing`).
- `/features` — Feature catalog overview.
- `/tasks-module` — Tasks module showcase.
- `/attendance-module` — Attendance module showcase.
- `/pricing` — Plan comparison (`Compare plans`, billing period toggle, `Included` / `Not included` matrix).
- `/about`, `/contact`, `/help`, `/privacy`, `/terms` — Company info, support contact, Help Center, Privacy Policy, Terms of Service.
- `/careers/[workspaceSlug]` — Public workspace careers portal showing published job openings, inline candidate application submission (`Apply now`, `Apply for {job.title}`, resume upload), or `Careers portal unavailable` when disabled.

### 2. Authentication, Activation & Onboarding (10 Pages)
- `/login` — Sign-in screen with Google OAuth (`GoogleSignInButton`), method tabs (`Password`, `WhatsApp OTP` when enabled, `Email OTP`), inline OTP `CodeStep`, `Mobile verification required` phone gate, Google link confirmation (`Confirm Google connection`), and two-factor authentication (`Authenticator` or recovery code).
- `/register` — Account creation with `GoogleSignInButton`, `Email & Password` / `Mobile WhatsApp OTP` tabs (when enabled), OTP verification, `Complete your profile`, and optional 2FA verification.
- `/verify-otp` — Legacy compatibility route that immediately `redirect('/login')` (OTP verification is inline across `/login`, `/register`, `/forgot-password`, and `/activate`).
- `/forgot-password` — Multi-step password reset via email/mobile code or recovery/authenticator code.
- `/auth/callback` — OAuth callback handler (`Signing you in`).
- `/activate` — Invited member account activation (`Your name`, `Choose a password`, OTP & optional 2FA verification).
- `/select-workspace` — Protected post-auth workspace picker (`Choose a workspace`).
- `/onboarding` — Workspace & user onboarding (`OnboardingFlow`, setup progress tracker).
- `/invitations/accept` & `/invitations/client/accept` — Workspace member and external client portal invitation acceptance pages.

### 3. Core Workspace, Daily Work, Notifications & Dashboards (12 Pages)
- `/dashboard` — Main customizable workspace dashboard (`DashboardViewSwitcher`, `DashboardQuickActions`, `DashboardFilterBar`, `CustomizableDashboardCanvas`, `AddWidgetModal`, `ConfigureWidgetModal`, `DashboardLoadingGrid` / `DashboardUnavailableBanner`, `TaskDetailDrawer`, `GettingStarted`; attendance check-in/out actions gated on `attendance` module + `attendance.create`).
- `/dashboards` — Custom dashboards & widget builder (`Add dashboard widget`).
- `/inbox` — Personal task inbox (`TaskDetailDrawer`, `AdvancedAddTaskModal`).
- `/today` — Tasks scheduled for today.
- `/upcoming` — Upcoming scheduled tasks.
- `/overdue` — Overdue tasks monitor.
- `/archive` — Searchable archived tasks browser.
- `/trash` — Soft-deleted tasks recovery queue.
- `/calendar` — Workspace calendar (`Calendar scope`, `Previous month` / `Next month`, `AdvancedAddTaskModal`).
- `/activity` — Workspace audit timeline with live WebSocket streaming toggle, date-range selector (`All Time` / `Today` / `Yesterday` / `Last 7 Days` / `Last 30 Days`), 8 quick filter tabs (`All`, `Created`, `Status`, `Comments`, `Completed`, `Assigned`, `Priority`, `Automations`), `ActivityFilterDrawer`, `ActivityDetailDrawer`, `TaskDetailDrawer`, and `ActivityExportModal`.
- `/checklists` — Global checklist item review queue (`All checks`, `Pending`, `Awaiting review`, `Approved`, `Changes requested`, search).
- `/notifications` — Workspace notification center with 8 inbox tabs (`All`, `Unread`, `Mentions`, `Assigned to me`, `Important`, `Needs acknowledgement`, `Reminders`, `Archived`), `Module` & `Priority` filters, `Search notifications`, `Mark all read`, `Acknowledge`, `Mark as read`/`unread`, `Mute updates`, `Snooze` (`1 hour` / `4 hours` / `Until tomorrow` / `Next week`), `Archive`, and `Preferences` link (`/settings/notifications`).

### 4. Tasks & Templates (5 Pages)
- `/tasks` & `/my-tasks` — Full workspace tasks hub (`WorkspaceTasksHub`): 4 layout views (`Table`, `List`, `Board`, `Calendar`), 3 scope tabs (`All tasks`, `Mine`, `By department` [hidden in personal workspaces]), Mine sub-modes (`Assigned to me`, `Assigned by me`, `Created by me`, `Following`, `All of these`), 12 status chips (`All`, `Pending`, `In progress`, `Completed`, `Overdue`, `Awaiting approval`, `Repeating`, `Blocked`, `On hold`, `Changes requested`, `Cancelled`, `Archived`), `SavedViewsModal`, `TaskAdvancedFilterDrawer`, `Group`-by selector, `BulkActionToolbar`, `AiTaskCreatorDialog`, `AdvancedAddTaskModal`, `TaskDetailDrawer`, `TaskDuplicateModal`, `TaskMoveModal`, and `LogTimeModal`.
- `/tasks/[taskId]` — Standalone task detail route (`TaskDetailDrawer`).
- `/templates` — Template gallery with `Task templates` & `Project templates` tabs, 6 category filters (`All`, `General`, `Engineering`, `Product`, `Marketing`, `Operations`), `Create task from template` (`AdvancedAddTaskModal`), `New project` (`ProjectFormModal`), archive, and `Launch project from template`.
- `/workload` — Team weekly capacity ledger (40h/week baseline) and `Rebalance suggestions` cards (gated by `workload.read` per `DEC-337`; hidden in personal/guest workspaces).

### 5. Projects, Departments, Clients & People (7 Pages)
- `/projects` — Portfolio index with 6 KPI cards, 6 primary tabs (`All Projects`, `My Projects`, `Managed by Me`, `Favorites`, `Active`, `Client Projects`), `More views` menu (`Recently Viewed`, `Internal Only`, `Overdue Projects`, `Completed Projects`, `Archived Projects`), 6 view modes (`Grid`, `List`, `Table`, `Kanban`, `Timeline`, `Archived`), collapsible filters (`classification`, `department`, `owner`, `priority`, `status`, `member`, `visibility`), and project/team modals.
- `/projects/[projectId]` — Project workspace with 8 tabs: `Overview` (progress mode/manual override), `Tasks` (5 sub-views: `Sections`, `Board`, `Table`, `Timeline`, and `Workload` gated by `workload.read`; bulk bar, search, overdue filter), `People` (team/clients, owner change), `Comments`, `Files`, `Milestones`, `Activity` (gated by `activity.view`), and `Settings` (share link, notification prefs, visibility, priority, workflow status).
- `/departments` — Department directory (`Grid view` / `List view`, search/filter/sort, modals), embedded `<OrgChart workspaceId={activeWorkspaceId} />`, `AddPersonModal`, and `AdvancedAddTaskModal`.
- `/departments/[departmentId]` — Department hub with **6 tabs**: `Overview` (Task Health & Progress), `Members`, `Tasks`, `Activity` timeline, `Reports`, and `Settings` (`DepartmentStructure`, `Department Configuration`, `Danger Zone`).
- `/clients` — Client records management (status/type filters, legal info, primary & additional contacts).
- `/people` & `/members` — Workspace People & Accounts console (`/members` renders `PeoplePage`): 12 people tabs (`All people`, `Team members`, `Employees`, `Managers`, `Administrators`, `Clients`, `Project collaborators`, `Guests`, `Pending invitations`, `Pending activations`, `Suspended`, `Archived`) plus conditional `Team access` (`TeamAccessPanel`) and `Roles & permissions` (`RolesPermissionsPanel`) tabs, role/department filters, bulk actions, `MemberDetailDrawer`, and `AddPersonModal`.

### 6. Ideas, Approvals, Reports & Analytics (6 Pages)
- `/ideas` — Innovation workspaces w/ 8 KPI cards, 4 spaces (`All Spaces`, `Sketchpad`, `Open Floor`, `Team Room`), 5 scopes (`All Ideas`, `My Ideas`, `Trending`, `Rejected`, `Archived`), 4 views (`Kanban` `IdeaBoard`, `List` `IdeaList`, `Grid` `IdeaCard`, `Calendar` `IdeaCalendar`), `AiIdeaComposer`, `Quick idea`, stage manager, bulk actions, `PromoteIdea` to task.
- `/approvals` — Enterprise Approval Center with 3 tabs (`Inbox` [`ApprovalCenter`], `Delegations` [`DelegationsPanel`], conditional `Reports` [`ApprovalReports`]), saved filters, search/sort, and `Rules and settings` (`/settings/tasks?tab=approval`).
- `/analytics` — Workspace analytics dashboard (`Refresh analytics`).
- `/reports` — Report Center (`ReportCenter`, redirects legacy `?shared=`/`?reportId=` queries to `/reports/analytics`) w/ 5 tabs (`Task Reports` [8 `InsightView` sub-pages: `overview`, `employees`, `departments`, `projects`, `time`, `approvals`, `recurring`, `deadlines`], `Team Workload`, `My Tasks Report`, `Saved Templates`, `Report History`), `Ask AI` (`AiReportRequest`), `New Report` (`ReportBuilder`), and `Live analytics` link.
- `/reports/analytics` — 8-tab live analytics & custom reporting suite (`Overview` [`VelocityTrendChart`, `DistributionDonut`, `WorkloadDistributionBar`, `Project Progress Snapshot`], `Task Reports`, `Employee Reports`, `Department Reports`, `Project Reports`, `Time Log Reports`, `Approval Reports`, `Saved Reports` [custom/standard & Scheduled Report Deliveries]), date/project/dept filters, CSV/Excel/PDF/Print exports, `ReportBuilderModal`, `ShareReportModal`, `ScheduleReportModal`, `PinToDashboardModal`, `TaskDetailDrawer`, and link to `/attendance/reports`.
- `/reports/approvals` — Dedicated approval SLA/turnaround analytics (`ApprovalReports`).

### 7. Attendance & Location Intelligence (18 Pages: 11 + 7)
- `/attendance` — Customizable 12-column employee & manager command center (`CommandCenterFilterBar`, `CommandCenterKpisWidget`, `EmployeeSelfServiceCommandWidget`, `LiveWorkforceBoardWidget`, `RealtimeActivityFeedWidget`, `OrgBreakdownWidget`, `DeviceAndPayrollHealthWidget`, `AttendanceExceptionInboxWidget`, `AttendanceAnalyticsWidget`, `AttendanceRecordsTableWidget`, `LiveSelfieCapturePanel`, `QrScannerDialog`, `VerificationEvidenceDrawer`, `EmployeeAttendanceDrawer`, `AttendanceLayoutCustomizerModal`, Governance banner).
- `/attendance/calendar` — Team & employee matrix calendar across 6 views (`Month`, `Week`, `Day`, `Year Heatmap`, `Custom Range`, `Organization Matrix`), filters (branch/dept/team/shift/status/work mode/leave/payroll lock/verification method), `Bulk Regularize Selected Attendance`, `Save view`, CSV export, Print, `EmployeeAttendanceDrawer`.
- `/attendance/corrections` — 3 tabs: `Regularization Requests`, `Verification & Risk Review Queue` (`VerificationReviewQueue`, `VerificationEvidenceDrawer`), and `Unified Approvals & Disputes` (`UnifiedApprovalCenterPanel`).
- `/attendance/devices` — 3 tabs (`Capture Sources & QR Kiosks` [`Create Office QR Terminal`, `QrSvgRenderer`, webhook adapter, employee badge/device ID], `Trusted Devices`, `Punch Verification Telemetry`) + `QR Verification Scan History` dialog.
- `/attendance/employees` — Attendance employee roster & onboarding shortcut (`AddPersonModal`).
- `/attendance/field` — Active work-mode switcher (`Office`, `Field duty`, `In transit`, `On-site wait`, `Remote`) + `GeoMap` across 6 tabs: `Overview & Hours`, `Live Availability`, `Locations & Authorizations`, `Client Visits`, `Journey Timeline`, and `Exceptions & Requests`.
- `/attendance/leave` — Re-exports `/leave`.
- `/leave` — Leave balances & application (`Apply for Leave`, start/end dates, requests, plus `Open HRMS Leave & Balances` link gated on `enabledModules.includes('hrms') && hasPermission('hrms.view')` per `DEC-337`).
- `/attendance/operations` — Admin ops console (`Unified Approvals & Disputes`, `Missing Punch Queue`, `Manual Entry & Sessions`, `Bulk Operations`, `XLSX / CSV Import`, `Supervisor & Crew`, `Adjustment Ledger`).
- `/attendance/reports` — Attendance report packs (`Monthly Timesheet`, `Late In / Punctuality`, `Leave & Absences`, `Excess Shift Hours`).
- `/attendance/settings` — `AttendancePoliciesHub` with 5 tabs: `Policies & Rules` (create/template/version/diff/schedule), `Hierarchy & Conflicts`, `Inspector & Waivers`, `Simulator & Recalc` (`Current Effective Policy` vs `Proposed Policy Comparison` + unlocked range recalc), and `Workspace Defaults` (weekday schedules Mon–Sun, geofence/network CIDRs, selfie liveness & retention, offline sync, allowed punch methods, Location Privacy/Consent/Retention & purge, Approval Chains/Monthly Closing toggles, `Spend & Channel Wallet Caps` link to `/billing?tab=wallet`, and `Plan Entitlements & Governance`).

#### Location Intelligence (7 Pages)
- `/location-intelligence` — Live team tracking `GeoMap`, search & department filter (falls back directly to `MyTrackingView` when lacking `location_intel.live_view`).
- `/location-intelligence/me` — Personal tracking history, pause/resume & gap explanations (`MyTrackingView`).
- `/location-intelligence/places` — Saved geofenced sites (`GooglePlaceSearch`, coordinates, shape, accuracy filter, long-stay threshold, arrival/departure alerts).
- `/location-intelligence/exceptions` — Location gap/exception review inbox.
- `/location-intelligence/people/[userId]` — Person `HistoryView` & permanent erasure (`Erase permanently`).
- `/location-intelligence/reports` — Dwell/visit map (`Where time was spent`, `Frequent stop areas`, `Most visited places`, `Recent geofence events`, `Departments` & `People` breakdown tables, `Show heatmap`, CSV/PDF exports).
- `/location-intelligence/settings` — Workspace tracking recording/detection toggles & member/role/department policy rules.

### 8. HRMS & Payroll Engine (28 Pages: 21 + 7)
Under `DEC-337`, all `/hrms/**` routes require `hasPermission('hrms.view')` in `route-access.ts` (`RouteAccessGate` shows `"Open Tasks"` fallback to plain members without `hrms.view`):

- `/hrms` — HRMS Overview (workforce composition, HRMS portals & shortcuts, expiring documents, probation reviews, recent joiners).
- `/hrms/me` — My HR Portal across 5 tabs (`Overview & tasks`, `Profile & corrections`, `Leave & time`, `Pay, payslips & tax`, `Expenses, assets & support`) + quick actions (`Request leave`, `WFH / OT / Correction`, `Submit expense`).
- `/hrms/directory` — People directory (`Table` / `List` / `Grid`, filters by branch/dept/status/account, `Add employee Record`, bulk import).
- `/hrms/employees/[employeeId]` — Full employee dossier across 7 tabs (`Overview & employment`, `Personal & qualifications`, `Attendance & shifts`, `Documents`, `Employment history`, `Confidential & bank`, `Audit trail`).
- `/hrms/org-chart` — Organization structure across 3 tabs (`Reporting hierarchy`, `Departments`, `Branches, entities, grades & teams`).
- `/hrms/leave` — Enterprise leave engine across 6 tabs (`Leave dashboard`, `Leave requests`, `Team calendar`, `Balances & ledger` [auditable ledger + Comp-Off FIFO lots & Expiry Sweep], `Attendance conflicts`, `Types, policies & blackouts`) + `Export ICS`.
- `/hrms/holidays` — Workspace holiday calendars (`Create holiday calendar`, `Add holiday date`).
- `/hrms/shifts` — Workforce scheduling (`Shift Templates`, `Roster Planner`, `Rotations & Rules`, `Staffing & Open Shifts`, `Swaps & Availability`, `Conflicts & Analytics`).
- `/hrms/approvals` — HRMS approval inbox + `DelegationsPanel`.
- `/hrms/team` — Manager Self-Service Hub w/ 7 availability KPIs (`Team size`, `Present today`, `On leave today`, `Working remotely`, `On-Duty today`, `Pending approvals`, `Month closing`), `Request hire` / `Request transfer`, and 5 tabs (`Team & availability`, `HRMS approval inbox`, `Probation & performance`, `Hiring & transfers`, `Approval delegations`).
- `/hrms/onboarding` — Onboarding plans, Probation tracker, Templates (`Start Employee Onboarding`).
- `/hrms/offboarding` — Resignation/exit initiation, `Reassign Open Tasks`, `Exit Interview Form`.
- `/hrms/recruitment` — ATS (`Requisitions`, `Job openings`, Kanban pipeline, interviews, `Generate Candidate Offer`, public careers portal toggle).
- `/hrms/performance` — `Goals & OKRs`, `Review cycles`, `Appraisals & 360 reviews`, `Improvement plans (PIP)`.
- `/hrms/learning` — Training & enrollments, `Skills & matrix`, `Skill gap analysis`, `Certifications`, `Succession planning`.
- `/hrms/assets` — Company Assets & Equipment inventory & custody tracking.
- `/hrms/documents` — Employee documents table, template builder, generator, expiry tracking & acknowledgments.
- `/hrms/policies` — Workforce policies, revision history, exception requests.
- `/hrms/helpdesk` — Service tickets + Confidential grievances (encrypted intake).
- `/hrms/analytics` — Executive analytics (`Attendance & overtime`, `Payroll cost & expense analysis`, `Lifecycle completion health`, turnover/retention, recruitment pipeline, custom report builder).
- `/hrms/settings` — Centralized HR config across 7 tabs (`Numbering & retention`, `Feature toggles`, `Custom fields, categories & forms`, `Field & document permissions`, `Policy exceptions`, `Automation & notifications`, `Audit trail`).

#### Payroll Sub-Suite (7 Pages)
- `/hrms/payroll` — Payroll overview (`Gross earnings`, `Net salary disbursement`, `Statutory & other deductions`, `Total CTC cost`, reconciliation ledger, department salary cost, recent runs).
- `/hrms/payroll/compensation` — Compensation table, wage type filters, `Revision timeline`, `Retroactive arrears`, PDF compensation letter download.
- `/hrms/payroll/structures` — Salary components (w/ AST formula validation & statutory flags) and scope-precedence `Salary templates`.
- `/hrms/payroll/runs` — Payroll run workbench (`Recalculate`, `Adjustment`, `Submit`/`Approve`/`Lock`/`Finalize & freeze`, `Publish payslips`, `Bank transfer CSV`, `Reverse`), `Readiness Center`, 5 sub-tabs (`Line items`, `Attendance cut-off` [Monthly Attendance Closing prepare/submit/approve/lock/reopen + `Verify Integrity & Diff` + `Attendance Cut-off & Discrepancy Reconciliation`], `Exceptions`, `Reports & variance`, `Manual UTR reconciliation`), Salary simulator, `Authorized Payroll Inputs` drawer, `Cross-Module Consistency Diagnostics`.
- `/hrms/payroll/payslips` — Payslips list + itemized Earnings & reimbursements vs Deductions.
- `/hrms/payroll/expenses` — Expense claims, Employee loans and advances, benefit & insurance plans.
- `/hrms/payroll/settings` — Cycle, proration & governance + Jurisdiction statutory rule sets.

### 9. Automations, Integrations, Workspaces, Settings, Billing & Portals (19 Pages)
- `/automations`, `/automations/new`, `/automations/[ruleId]` — Workflow automation studio (`My rules` [`RulesTab`], `Examples` [`ExamplesTab`], `Run history` [`RunHistoryTab` gated by `automation.history`] + usage limits) & visual `RuleEditor` (`When — What starts the rule?`, `If — Only when these are true` w/ nested ALL/ANY groups, `Then — Do these, in order`, `Timing and safety`, `TestDialog`, `ScheduleEditor`, `WebhookTriggerPanel`).
- `/integrations`, `/integrations/connected`, `/integrations/activity`, `/integrations/settings` — Integration marketplace, `Connected` drawer, `Activity` logs (outcome/integration filter), MCP tool calls, Message routing, 30-day usage.
- `/settings` — Account & Workspace Settings across up to 9 tabs: `My Profile` (`AccountSettingsLink`, `Default due time` shortcut), `Notifications & Quiet Hours`, `Appearance` (`Light`/`Dark`/`System`), `Sign-in & Security` (`PersonalAccountSecurityPanel`, `WorkspaceSignInPolicy`), `Workspace & Branding` (+ `Tasks Settings Engine` shortcuts), `Modules & Features` (`enabledModules` toggles w/ `checkModuleDisableImpact` warning), `AI usage & billing` (redirects to `/billing?tab=ai`), `Integrations` (WhatsApp Business API & SMTP quick cards linking to `/integrations`), `Billing & Plan` (`/billing` shortcut).
- `/settings/tasks` — Task engine config (`Approvals`, `Checklists`, `Default due time`, `Fields`, `Filters`, `Reminders`, `Time Tracking`, `Workload`).
- `/settings/locations` — Saved workspace locations (`LocationPinPickerMap`).
- `/settings/notifications` — Workspace notification settings & personal preferences.
- `/workspaces` — Multi-workspace console across 3 tabs (`Active Workspaces`, `Archived`, `Pending Invitations`), search, favorite/pin toggles, `Switch Here`, `/people` & `/settings?tab=workspace` links, `CreateWorkspaceWizardModal`, `Duplicate Workspace Configuration` modal (clone settings, `enabledModules`, roles, task/project templates without copying operational data), `Transfer Workspace Ownership`, `Archive`/`Restore`, `Leave`, `Permanently Delete Workspace` (read-only module badges on cards; role matrices live in `/people`, live module toggles in `/settings?tab=modules`).
- `/billing` — Billing hub rendering `PersonalBilling` for personal workspaces and `ModularBilling` for organizational workspaces across up to 10 tabs (`Overview`, `Plans`, `Modules`, `Seats`, `Workspaces & members`, `Usage and limits`, `AI credits` [`AiUsageBilling`], `Wallet` [`Balances`, `Recharge`, `Central Wallet Spend Controls` for `AUTOMATION`/`NOTIFICATION`, `Transactions`], `Payments and invoices`, `Billing details` & Consents).
- `/account` — Personal account center (`My Profile`, `Login Methods`, `Connected Accounts`, `Password & Security`, `Two-Factor Authentication`, `Active Sessions`, `Security Activity`, `My Workspaces`, `Pending Invitations`, `Notification Preferences`).
- `/affiliate` — Affiliate partner dashboard (`Your referral link`, `Results`, `Payouts`).
- `/support` — Workspace support requests & temporary support access toggle.
- `/client-portal` & `/client-portal/reports` — External client portal w/ 4 KPI cards (`Shared Projects`, `Pending Your Action`, `Shared Milestones`, `Unread Updates`), `Switch Client Business Workspace` / `Switch Shared Project`, optional back link to Team Workspace, 7 tabs (`Overview` w/ `SmartActionCenterWidget` & `Recent Shared Updates`, `Approvals`, `Deliverables` [`Submit Task Request`], `Milestones`, `Files`, `Discussion`, `Notifications & Profile`), plus `/client-portal/reports` (`ReportCenter` in `client` mode).
- `/super-admin/[[...section]]` — Platform administration shell dispatching **57** route keys (`Overview`, `Customers`, `Billing`, `Monetization`, `AI Management`, `Platform Management`, `Infrastructure`, `Administration`, plus `settings/integrations` alias) inside `AdminShell` (`PLATFORM_MFA_REQUIRED` 2FA guard, global search, AI alerts, light/dark toggle, audited `"Log in as user"` impersonation with global `ImpersonationBanner`).
