# INTELLIX.BOT — GRAPHITE 2.0 MOBILE IMPLEMENTATION REPORT

> **Scope**: `mobile-frontend/` only (Part 1 `DEC-338` + Part 2 `DEC-339`, building on `DEC-325`..`DEC-337`).
> **Date**: 2026-12-10 · **Status**: `COMPLETE & VERIFIED (Web Preview + Jest + Static/Bundle Checks; Physical Native Device QA Pending Hardware Binaries)`

---

## 1. Executive Summary

Intellix.Bot's mobile application (`mobile-frontend/`) has been transformed end-to-end across Part 1 and Part 2 into the **Graphite 2.0** flagship design language while preserving all backend API contracts (`contracts/api/openapi.json`), authentication/OTP flows, 4-layer server-authoritative module visibility (`capabilities.ts`), workspace epoch isolation (`scope.epoch`), offline queueing (`outboxQueue`), and native capability fail-closed guards.

Key deliverables completed across Part 1 (`DEC-338`) and Part 2 (`DEC-339`):

- **Unified Graphite 2.0 Design Tokens & Contrast Parity**: Reconciled Light and Dark surfaces, WCAG AA text contrast (`#666B75` light secondary text at 4.91:1 on `#F5F5F7`, `#C42F3A` danger text on `#FDEBED` at 4.79:1), Dark-mode elevated control separation (`#24262B` `surfaceElevated` on `#1A1B1F` secondary panels for `Button`, `DateField`, `TimeField`, `Segmented`, `BoardView`, `TaskDetailScreen`, `FilesTab`, `CommentsTab`), and unified chart/focus tokens (`chartTrack`, `chartGrid`, `chartNeutral`, `focusRing`, `selectionSurface`).
- **Complete Legacy UI Kit Convergence**: Retired **100%** of callers in `mobile-frontend/src/` and `mobile-frontend/tests/` off deprecated `components/forms.tsx` (10 callers migrated), `components/workflow.tsx` (8 callers migrated), and `features/tasks/workspace/ui.tsx` (all 5 callers migrated via `design/components/*`, `components/Notice.tsx`, and `design/components/CompletionCircle.tsx`). `grep` confirms **0 remaining code imports** of deprecated UI kits across `src/` and `tests/`.
- **Enterprise Modules & Responsive Flagship Screens**:
  - **Attendance (`UIX-028` resolved)**: Upgraded `TodayAttendanceCard` (`hero` Signature Graphite card with `surfaceInverse`, `monoMetric` live work clock, `radius.full` shift progress bar, In/Out/Shift/Verification rows, and guided 3-step verification status badge) alongside flattened `AttendanceHomeScreen`, `AttendanceCalendarPanel`, `AttendanceRequestsScreen`, `AttendanceHistoryScreen`, `AttendancePolicyScreen`, `TeamAttendanceScreen`, `TeamMatrixPanel`, `MobileFieldDutyPanel`, `MobileOperationsInboxPanel`, `MobileSupervisorCrewPanel`, and `MobileTeamFieldBoardPanel`.
  - **HRMS & Leave (`UIX-027` resolved)**: Upgraded all **18** HRMS screens (`HrmsHomeScreen`, `HrmsDirectoryScreen`, `HrmsAnalyticsScreen` with real SVG `BarChart`, `HrmsLeaveScreen`, `HrmsHelpdeskScreen`, `HrmsManagerHubScreen`, `HrmsApprovalsScreen`, `HrmsDocumentsScreen`, `HrmsEmployeeProfileScreen`, `HrmsExpensesScreen`, `HrmsLearningAssetsScreen`, `HrmsOnboardingScreen`, `HrmsOrgChartScreen`, `HrmsPayslipsScreen`, `HrmsPerformanceScreen`, `HrmsPoliciesScreen`, `HrmsSelfServiceScreen`, `HrmsShiftsScreen`) and all **3** Leave screens (`LeaveApplyScreen`, `LeaveApprovalsScreen`, `MyLeaveScreen`) with flat surfaces and `sizes.maxContent` (`720pt`) tablet centering.
  - **Projects, Approvals, Ideas, Intellix AI, Analytics/Reports/Workload, Notifications, Directory/People, Billing, Onboarding & Auth (`AUTH-UI-320` resolved)**: Flattened bordered boxes, unified pickers and `ActionSheetModal` sheets, switched `MfaScreen` onto shared `<Segmented>`, fixed `'JetBrainsMono-Regular'` in `OtpInput.tsx` onto `fontFamilies.monoRegular`, resolved `320px` horizontal overflow in `PhoneInput.tsx` (`minWidth: 0`) and `OtpInput.tsx` (flex digit tiles), normalized `12px` vertical button spacing + `440pt` column centering on `MethodPickerScreen` and Auth/Onboarding flows, and enforced `sizes.maxContent` (`720pt`) centering across `DirectoryHomeScreen`, `DetailScreens`, `InvitationsScreen`, `InviteCreateScreen`, `WorkspaceList`, `OrgChartScreen`, `AnalyticsScreen`, `Report*`, and `Workload*`.

---

## 2. Complete Screen, Panel, Tab & Sheet Inventory

All application feature views under `mobile-frontend/src/features/`:

| Domain | Screens / Tabs / Panels / Sheets Verified in `src/features/` |
|---|---|
| **Workspaces & Shell** | `WorkspaceHomeScreen`, `MoreHubScreen`, `WorkspaceAdminScreens`, `WorkspaceHeaderTitle` (`TenantRootTopBar`, `WorkspaceModuleBar`), `WorkspaceSwitcherSheet`, `WorkspaceList`, `ShellSurfaces` |
| **Home, Daily & Search** | `DashboardScreen`, `HomeDashboard`, `MyWorkScreen`, `ActionCenterPanel`, `ActivityFeedScreen`, `SavedViewsScreens`, `SearchScreen` |
| **Tasks & Collaboration** | `TasksHomeScreen`, `TaskDetailScreen`, `ChecklistReviewScreen`, `TaskTemplatesScreen`, `CreateTaskSheet`, `EditTaskSheet`, `CommentsTab`, `FilesTab`, `CompletionSheet`, `LabelManagerSheet`, `LocationPanel`, `ProofPanel`, `AssigneeSheet`, `OptionPickerSheet`, `ChecklistItemPanel`, `InboxView`, `ArchiveView`, `TrashView`, `BoardView`, `TaskListView`, `sheets.tsx` (`FilterSheet`) |
| **Attendance & Workforce Ops** | `AttendanceHomeScreen`, `AttendanceHistoryScreen`, `AttendancePolicyScreen`, `AttendanceRequestsScreen`, `TeamAttendanceScreen`, `TodayAttendanceCard`, `AttendanceCalendarPanel`, `TeamMatrixPanel`, `MobileFieldDutyPanel`, `MobileOperationsInboxPanel`, `MobileSupervisorCrewPanel`, `MobileTeamFieldBoardPanel` |
| **HRMS (18 Screens)** | `HrmsHomeScreen`, `HrmsDirectoryScreen`, `HrmsAnalyticsScreen`, `HrmsApprovalsScreen`, `HrmsDocumentsScreen`, `HrmsEmployeeProfileScreen`, `HrmsExpensesScreen`, `HrmsHelpdeskScreen`, `HrmsLearningAssetsScreen`, `HrmsLeaveScreen`, `HrmsManagerHubScreen`, `HrmsOnboardingScreen`, `HrmsOrgChartScreen`, `HrmsPayslipsScreen`, `HrmsPerformanceScreen`, `HrmsPoliciesScreen`, `HrmsSelfServiceScreen`, `HrmsShiftsScreen` |
| **Leave & Location Intel** | `LeaveApplyScreen`, `LeaveApprovalsScreen`, `MyLeaveScreen`, `MyTrackingScreen`, `TeamLocationScreen` |
| **Projects & Portfolio** | `ProjectsHomeScreen`, `ProjectDetailScreen`, `ProjectFormSheet`, tabs: `OverviewTab`, `StructureTab`, `MilestonesTab`, `PeopleTab`, `FilesTab`, `DiscussionTab`, `ActivityReportsTab` |
| **Approvals & Ideas** | `ApprovalsInboxScreen`, `ApprovalDetailScreen`, `ApprovalActionSheet`, `InboxFilterSheet`, `IdeasHomeScreen`, `IdeaDetailScreen`, `IdeaConvertScreen`, `QuickIdeaCaptureSheet`, `IdeaAiEnhanceSheet`, `IdeaSheets` |
| **Intellix AI** | `AiAssistantScreen`, `AiTaskCreatorScreen`, `AiDraftCard`, `AiTextActionMenu`, `VoiceCaptureBar` |
| **Analytics, Reports, Workload & Billing** | `AnalyticsScreen`, `ReportsHomeScreen`, `ReportDetailScreen`, `ReportGenerateScreen`, `WorkloadScreen`, `WorkloadMemberScreen`, `BillingScreen` |
| **Directory, People & Invitations** | `DirectoryHomeScreen`, `DetailScreens`, `OrgChartScreen`, `AddPeopleScreen`, `PersonAdminPanel`, `StructureAdminPanels`, `OrganizationInvitationsScreen`, `InvitationManageSheet`, `InvitationsScreen`, `InviteCreateScreen` |
| **Notifications & Inbox** | `InboxScreen`, `NotificationSettingsScreen`, `AnnouncementsCard` |
| **Auth & Onboarding** | `MethodPickerScreen`, `PhoneInputScreen`, `OtpVerifyScreen`, `EmailInputScreen`, `PasswordScreen`, `EmailOtpVerifyScreen`, `MfaScreen`, `AccountLinkScreen`, `PhoneGateScreen`, `AccountFlowScreen`, `OnboardingWizardScreen` |
| **Account, Security & Profile** | `AccountHomeScreen`, `ProfileScreen`, `PreferencesScreen`, `IdentitiesScreen`, `IdentifierSheet`, `SignInMethodsScreen`, `ChangePasswordScreen`, `TwoFactorScreen`, `DevicesScreen`, `SecurityEventsScreen` |

---

## 3. Redesigned Modules Summary

- **Part 1 (`DEC-338`)**: Design system tokens & typography, navigation chrome & 5-tab bar, Home dashboard & `HeroProgressRing`, Daily (`MyWork`, `Dashboard`, `SavedViews`, `ActivityFeed`, `ActionCenterPanel`), Global Search, Tasks Home (`List`/`Board`), Filters, `TaskDetailScreen` independent tab panes, `CreateTaskSheet`/`EditTaskSheet`, and `CommentsTab` voice playback/transcription/threads.
- **Part 2 (`DEC-339`)**: Attendance (Signature Graphite Hero + verification flow + field/crew/ops/matrix panels), all 18 HRMS screens + SVG analytics chart + Leave + Location Intel alignment, Projects portfolio & all 7 tabs, Approvals inbox/detail/sheets, Ideas inbox/detail/convert/AI sheets, Intellix AI Hub/Task Creator/Draft/Voice panels, Analytics/Reports/Workload, Directory/People/OrgChart/Invitations/Workspaces tablet framing, Notifications Inbox/Settings, Auth (`MethodPicker`, `PhoneInput`, `OtpInput`, `MfaScreen`, `AccountFlow`) & Onboarding, Account/Security (`Profile`, `IdentifierSheet`, `TwoFactor`), and Read-Only Billing.

---

## 4. Updated & Converged Shared Components

| Layer | File | Key Updates |
|---|---|---|
| **Design Primitives (`src/design/components/`)** | `Button.tsx` | Dark-mode `secondary` buttons elevate to `tokens.surfaceElevated` (`#24262B`) inside `#1A1B1F` panels while remaining `#FFFFFF` in Light. |
| | `Segmented.tsx` | Track `surfaceSecondary`, active thumb `surface`/`surfaceElevated` + `hairlineWidth` divider, `minHeight: 42` inside `padding: 3` (`48pt` total touch target). |
| | `Chip.tsx` | Flat resting `surfaceSecondary`, selected brand tint + `check` icon, `sizes.touch` (`48pt`) hit wrapper. |
| | `CompletionCircle.tsx` *(New)* | Extracted from deprecated `workspace/ui.tsx`; `48pt` touch height + `hitSlop`, `accessibilityRole="checkbox"`, `Icon` check mark, server tint support. |
| | `TextField.tsx`, `SearchField.tsx` | `minWidth: 0` flex containment (eliminates 320px overflow), `48pt` height, borderless resting `surfaceSecondary`, focus/error rings. |
| | `Disclosure.tsx`, `ScreenState.tsx`, `ActionMenuSheet.tsx`, `Sheet.tsx`, `DateTimePickerSheet.tsx`, `Badge.tsx`, `StatusTag.tsx`, `Icon.tsx`, `Glyph.tsx`, `BrandIcon.tsx`, `Avatar.tsx`, `Screen.tsx` | Unified surfaces, SVG icons, `radius['2xl']` bottom sheets, `sizes.maxContent` (`720pt`) centering, `SyncNotice` flat banners. |
| **Composed Helpers (`src/components/`)** | `Notice.tsx` *(New)* | Exports `Notice`, `FlatSection`, `ChipGroup`, `ToggleRow`, `ActionSheetModal`, and `TextAction` — retiring all callers of `forms.tsx` and `workflow.tsx`. |
| | `DateField.tsx` | `DateField` and `TimeField` migrated onto flat `surfaceSecondary` / dark `surfaceElevated` panels (`sizes.control.md`, `48pt`) with error rings shown only on invalid input. |
| | `Panel.tsx` | Flat `surfaceSecondary` panels with `InPanelContext` anti-nested-card guard. |

---

## 5. Final Design Token References (`src/design/tokens.ts`, `src/design/theme.ts`)

| Token Group | Light Theme (`graphiteTokens.light`) | Dark Theme (`graphiteTokens.dark`) |
|---|---|---|
| **Surfaces** | `canvas: #FFFFFF`, `surface: #FFFFFF`, `surfaceElevated: #FAFAFC`, `surfaceSecondary: #F5F5F7`, `surfaceTertiary: #EFF0F2`, `surfacePressed: #ECEEF2`, `surfaceInverse: #202124` | `canvas: #111214`, `surface: #1A1B1F`, `surfaceElevated: #24262B`, `surfaceSecondary: #1A1B1F`, `surfaceTertiary: #24262B`, `surfacePressed: #2C2E35`, `surfaceInverse: #F2F3F5` |
| **Text** | `textPrimary: #202124`, `textSecondary: #666B75` *(WCAG AA 4.91:1 on `#F5F5F7`)*, `textDisabled: #8B9099`, `textInverse: #FFFFFF` | `textPrimary: #F2F3F5`, `textSecondary: #A1A1AA`, `textDisabled: #5A5F69`, `textInverse: #111214` |
| **Brand & Focus** | `brandPrimary: #234AFF`, `brandFill: #234AFF`, `brandSubtle: #E9EEFF`, `focusRing: #234AFF`, `selectionSurface: #E9EEFF` | `brandPrimary: #7B93FF`, `brandFill: #3355FF`, `brandSubtle: #1C2550`, `focusRing: #7B93FF`, `selectionSurface: #1C2550` |
| **Status & Dividers** | `statusSuccess: #15803D`, `statusWarning: #B45309`, `statusDanger: #DC2626`, `semanticDanger: #C42F3A`, `borderDefault`/`hairline: #E8E9ED` | `statusSuccess: #3FC98C`, `statusWarning: #F0B23C`, `statusDanger: #FF6B73`, `borderDefault`/`hairline: #292B30` |
| **Charts** | `chartTrack: #EAECEF`, `chartGrid: #E8E9ED`, `chartNeutral: #666B75` | `chartTrack: #24262B`, `chartGrid: #292B30`, `chartNeutral: #A1A1AA` |

- **Spacing (`spacing`)**: `xs: 4`, `sm: 8`, `md: 12`, `base: 16`, `lg: 20`, `xl: 24`, `'2xl': 32`, `'2.5xl': 40`, `'3xl': 48`.
- **Corner Radii (`radius`)**: `sm: 4`, `md: 8`, `lg: 12`, `xl: 16`, `'2xl': 20`, `full: 9999`.
- **Sizes (`sizes`)**: `touch: 48`, `control: {sm: 36, md: 48, lg: 52}`, `icon: {sm: 16, md: 20, lg: 24}`, `avatar: {xs: 20, sm: 24, md: 32, lg: 40, xl: 56}`, `fab: 56`, `tabBar: 60`, `maxContent: 720`.
- **Motion (`motion`)**: `fast: 120`, `base: 200`, `slow: 280`, `chart: 400`, `pulse: 900` (all animations check `useReducedMotion()` and skip when enabled).

---

## 6. Typography Configuration (`src/design/typography.ts`)

- Configured font families (`fontFamilies.sansRegular`/`Medium`/`SemiBold`/`Bold`, `fontFamilies.monoRegular`/`Medium`) mapping IBM Plex Sans & JetBrains Mono with platform fallback behavior.
- Fixed raw PostScript `'JetBrainsMono-Regular'` in `OtpInput.tsx` onto `fontFamilies.monoRegular`.
- Scale includes `displayLg` (36pt), `heroMetric` (32pt), `monoMetric` (28pt monospace tabular), `displaySm` (28pt), `titleScreen` (24pt), `headingLg` (22pt), `headingMd` (18pt), `headingSm` (15pt), `bodyLg`/`bodyMd`/`bodySm`, `labelLg`/`labelMd`/`labelSm`, `caption`, and `monoSm` (12pt monospace tabular) with `fontVariant: ['tabular-nums']` for timers, attendance counters, financial figures, and metrics.
- **Note (`FONTS-001`)**: `.ttf` binaries are not bundled in `assets/fonts/` (`FONTS.md` only); Web preview & native builds fall back cleanly to system fonts without missing-file crashes.

---

## 7. SVG & Icon Inventory

- **`Icon.tsx` (`lucide-react-native` + `react-native-svg`)**: Unified `1.75` stroke weight across all semantic icons (`search`, `filter`, `list`, `board`, `plus`, `more`, `check`, `chevron-*`, `arrow-left`, `close`, `calendar`, `clock`, `archive`, `bookmark`, `link`, `list-checks`, `message`, `paperclip`, `repeat`, `volume`, and 57+ total icons).
- **`Glyph.tsx`**: Unified `1.75` stroke weight tab bar glyphs.
- **`BrandIcon.tsx`**: Official vector SVGs for `google`, `whatsapp`, `microsoft`, and `slack` integrations.
- **Original Identity**: Preserved IntellixBot monogram badge and proportions.
- **Zero Emoji UI Icons**: Emoji icons removed from controls, pickers, empty states, and tabs (server reaction strings preserved only as data in `CommentsTab`).

---

## 8. Dashboard & Attendance Widget Inventory

- **`HeroMetricCard`** (`surfaceInverse` signature card with optional SVG `HeroProgressRing` / `Sparkline`).
- **`TodayAttendanceCard`** (`hero` mode for Attendance Home + `compact` mode for Home Dashboard, showing server-anchored `monoMetric` timer, shift progress track, In/Out/Shift/Verification rows, 3-step verification status, Break sheet trigger, and honest offline/sync banners).
- **`MetricCard` & `MetricGrid`**, **`DashboardWidget`** (`KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`), **`ProgressBar`**, **`Timeline`**, and **`HrmsHomeScreen`** / **`HrmsAnalyticsScreen`** KPI strips (removing duplicate metric repetition from HRMS Home).

---

## 9. Navigation Improvements

- Compact two-row **`TenantRootTopBar`**: `WorkspaceHeaderTitle` (monogram + switcher + Search, Notifications `CountBadge`, Account Avatar) above 4-layer capability-gated **`WorkspaceModuleBar`** (`surfaceInverse` segmented switcher).
- **`TenantNavigator`**: `60pt` bottom tab bar (`Home`, `Tasks`, `Approvals` live badge, `Projects`, `More`), refined `surfaceInverse` active pill, server-authoritative tab visibility (`useCapability`), and **`MoreHubScreen`** searchable active-module-first navigation.
- Responsive tablet containment (`sizes.maxContent = 720pt`) applied uniformly across Home, Tasks, Attendance, HRMS, Leave, Projects, Approvals, Ideas, AI, Analytics, Reports, Workload, Directory, People, OrgChart, Invitations, Notifications, Account, Billing, and Workspaces (`440pt` auth column).

---

## 10. Charts & Analytics Improvements (`src/components/charts/`)

- Unified SVG chart primitives built with `react-native-svg` + `chartMath.ts`: `LineChart`, `BarChart`, `DonutChart`, `SemiGauge`, `ProgressBar`, `Sparkline`, and `HeroProgressRing`.
- Wireframes replaced with real API-backed charts including `BarChart` department breakdown in `HrmsAnalyticsScreen`, touch-point inspection, semantic track/grid tokens (`chartTrack`, `chartGrid`), accessible text summaries, honest empty states, and `useReducedMotion()` support.

---

## 11. Interaction Improvements

- `Segmented` bumped to `minHeight: 42` (`48pt` total height) and used consistently (replacing custom border tabs in `MfaScreen`).
- `CompletionCircle` promoted to shared `48pt`-target accessible checkbox toggle.
- `CommentsTab` reaction controls bumped to `sizes.touch` (`48pt`), with `KeyboardAvoidingView` bottom composer, fail-closed voice playback/recording states, and independent scrolling panes in `TaskDetailScreen`.
- `ConfirmActionSheet` / `ActionSheetModal` / `Sheet` progressive disclosure standardized across HRMS, Attendance, Tasks, Projects, Approvals, Ideas, Account, and People without `Alert.alert` option pickers.

---

## 12. Light & Dark Theme Coverage

- Full Light (`#FFFFFF` / `#F5F5F7` / `#FAFAFC`) and Dark (`#111214` / `#1A1B1F` / `#24262B`) theme parity verified across all shared primitives, Attendance hero & secondary controls, HRMS Directory/Analytics, Projects/Approvals/Ideas/AI/Billing, and Auth screens in automated `part1-graphite-screens.test.tsx`, `part2-graphite-screens.test.tsx`, and `graphite-v2-ui.test.tsx`.
- Resolved `UIX-027` (`HrmsDirectoryScreen` dark mode rows + centering) and `UIX-028` (`TodayAttendanceCard` dark clock contrast & button separation).

---

## 13. Accessibility Improvements

- Enforced `48pt` minimum touch targets (`sizes.touch = 48`) across buttons, segmented controls, filter chips, checkbox circles (`CompletionCircle`), picker rows (`DateField`/`TimeField`), reaction buttons (`CommentsTab`), accordion toggles (`OrgChartScreen`), and discussion reactions (`DiscussionTab`).
- Verified WCAG AA contrast (`>= 4.5:1`) for `textSecondary` (`#666B75`), `semanticDanger` (`#C42F3A` on `#FDEBED`), and `brandFill` + `textOnBrand` in both schemes.
- Preserved `accessibilityRole`, `accessibilityState`, `accessibilityLabel`, `accessibilityLiveRegion`, `useReducedMotion()` guards, and `allowFontScaling` (`Text`). Status indicators pair color with text labels and icons.

---

## 14. Performance Improvements

- Virtualized long lists (`FlatList` / `SectionList`) across HRMS Directory, Payslips, Documents, Approvals, Attendance Team/History, Directory, Invitations, OrgChart, Projects, Ideas, Reports, and Comments.
- Lazy shift fetching (`HrmsShiftsScreen`), independent tab scroll containers (`TaskDetailScreen`), memoized chart geometry (`chartMath.ts`), and eliminated deprecated UI kit indirection layers (`forms.tsx`, `workflow.tsx`, `workspace/ui.tsx`).

---

## 15. Files Modified & Created (`mobile-frontend/`)

- **Modified (130 files in `mobile-frontend/`)**:
  - `package.json`, `vite.web.config.ts`, `web-preview/index.html`
  - `src/access/capabilities.ts`, `src/api/{problem-details.ts,responses.ts}`
  - `src/navigation/{TenantNavigator.tsx,index.tsx,types.ts}`
  - `src/design/{theme.ts,tokens.ts,typography.ts}`
  - `src/design/components/`: `ActionMenuSheet.tsx`, `Badge.tsx`, `Button.tsx`, `Chip.tsx`, `DateTimePickerSheet.tsx`, `Disclosure.tsx`, `Glyph.tsx`, `Icon.tsx`, `ListRow.tsx`, `ScreenState.tsx`, `SearchField.tsx`, `Segmented.tsx`, `Sheet.tsx`, `StatusTag.tsx`, `Text.tsx`, `TextField.tsx`, `Toast.tsx`
  - `src/components/`: `DateField.tsx`, `Panel.tsx`, `SyncNotice.tsx`, `workflow.tsx`, `charts/{BarChart,DonutChart,LineChart,MetricCard,ProgressBar,index}.{ts,tsx}`
  - `src/features/account/`: `Avatar.tsx`, `QrCode.tsx`, `ui.tsx`, `screens/{AccountHomeScreen,IdentifierSheet,ProfileScreen,TwoFactorScreen}.tsx`
  - `src/features/ai/`: `components/{AiDraftCard,AiTextActionMenu,VoiceCaptureBar}.tsx`, `screens/{AiAssistantScreen,AiTaskCreatorScreen}.tsx`
  - `src/features/analytics/screens/AnalyticsScreen.tsx`
  - `src/features/approvals/`: `components/{ApprovalActionSheet,ApprovalRow,InboxFilterSheet,PersonPicker,TaskApprovalSection}.tsx`, `screens/{ApprovalDetailScreen,ApprovalsInboxScreen}.tsx`
  - `src/features/attendance/`: `components/{AttendanceCalendarPanel,MobileFieldDutyPanel,MobileOperationsInboxPanel,MobileSupervisorCrewPanel,MobileTeamFieldBoardPanel,TeamMatrixPanel,TodayAttendanceCard}.tsx`, `screens/{AttendanceHistoryScreen,AttendanceHomeScreen,AttendancePolicyScreen,AttendanceRequestsScreen,TeamAttendanceScreen}.tsx`
  - `src/features/auth/`: `accountFlows/AccountFlowScreen.tsx`, `components/{OtpInput,PhoneInput}.tsx`, `screens/{AccountLinkScreen,EmailInputScreen,MethodPickerScreen,MfaScreen,OtpVerifyScreen,PasswordScreen,PhoneGateScreen,PhoneInputScreen}.tsx`
  - `src/features/billing/BillingScreen.tsx`
  - `src/features/daily/screens/{ActionCenterPanel,ActivityFeedScreen,DashboardScreen,MyWorkScreen,SavedViewsScreens,SearchScreen}.tsx`
  - `src/features/dashboards/`: `components/HomeDashboard.tsx`, `useDashboardPrefs.ts`, `useHomeDashboard.ts`
  - `src/features/directory/screens/{DetailScreens,DirectoryHomeScreen}.tsx`
  - `src/features/hrms/screens/`: all **18** screens (`HrmsAnalyticsScreen`, `HrmsApprovalsScreen`, `HrmsDirectoryScreen`, `HrmsDocumentsScreen`, `HrmsEmployeeProfileScreen`, `HrmsExpensesScreen`, `HrmsHelpdeskScreen`, `HrmsHomeScreen`, `HrmsLearningAssetsScreen`, `HrmsLeaveScreen`, `HrmsManagerHubScreen`, `HrmsOnboardingScreen`, `HrmsOrgChartScreen`, `HrmsPayslipsScreen`, `HrmsPerformanceScreen`, `HrmsPoliciesScreen`, `HrmsSelfServiceScreen`, `HrmsShiftsScreen`)
  - `src/features/ideas/`: `components/{IdeaAiEnhanceSheet,IdeaSheets}.tsx`, `screens/{IdeaConvertScreen,IdeaDetailScreen,IdeasHomeScreen}.tsx`
  - `src/features/invitations/screens/{InvitationsScreen,InviteCreateScreen}.tsx`
  - `src/features/leave/screens/{LeaveApplyScreen,LeaveApprovalsScreen,MyLeaveScreen}.tsx`
  - `src/features/notifications/`: `AnnouncementsCard.tsx`, `screens/{InboxScreen,NotificationSettingsScreen}.tsx`
  - `src/features/onboarding/screens/OnboardingWizardScreen.tsx`
  - `src/features/people/screens/{AddPeopleScreen,InvitationManageSheet,OrgChartScreen,OrganizationInvitationsScreen,PersonAdminPanel,StructureAdminPanels}.tsx`
  - `src/features/projects/`: `screens/{ProjectDetailScreen,ProjectsHomeScreen}.tsx`, `tabs/{ActivityReportsTab,DiscussionTab,FilesTab,MilestonesTab,OverviewTab,PeopleTab,StructureTab}.tsx`
  - `src/features/reports/screens/{ReportDetailScreen,ReportGenerateScreen,ReportsHomeScreen}.tsx`
  - `src/features/tasks/`: `api/{collabSchemas,collaboration,schemas,tasks}.ts`, `detail/{CommentsTab,FilesTab,TaskDetailScreen}.tsx`, `editor/{CreateTaskSheet,EditTaskSheet}.tsx`, `views/{ArchiveView,BulkSelection,ChecklistReviewScreen,InboxView,TaskRowItem,TaskTemplatesScreen,TasksHomeScreen,TrashView}.tsx`, `workspace/{BoardView,TaskListView,sheets,ui}.tsx`
  - `src/features/workload/screens/{WorkloadMemberScreen,WorkloadScreen}.tsx`
  - `src/features/workspaces/`: `contextStore.ts`, `index.ts`, `types.ts`, `screens/{WorkspaceHeaderTitle,WorkspaceHomeScreen,WorkspaceList,WorkspaceSwitcherSheet}.tsx`
  - `tests/unit/{design/graphite-v2-ui.test.tsx,hrms.test.ts,part10/collaboration.test.ts}`
- **Created in `mobile-frontend/`**:
  - `src/components/{Notice,Timeline}.tsx`
  - `src/components/charts/{HeroMetricCard,SemiGauge}.tsx`
  - `src/design/components/{Avatar,CompletionCircle,Screen}.tsx`
  - `src/features/workspaces/{moreHub.ts,screens/MoreHubScreen.tsx,screens/WorkspaceAdminScreens.tsx}`
  - `src/infrastructure/audio/audioPlayer.ts`
  - `src/navigation/targetRoutes.ts`
  - `tests/unit/design/{part1-graphite-screens,part2-graphite-screens,redesign-primitives}.test.tsx`, `tests/unit/member-hrms-hidden.test.ts`, `tests/unit/more-hub/{more-hub-model.test.ts,home-and-more-render.test.tsx}`, `tests/unit/top-bar-module-switcher.test.tsx`, `tests/unit/validation-payloads.test.ts`

*(Count verified from `git status --short mobile-frontend/` before final `.ai/` doc updates: 130 modified tracked files + 18 untracked source/test files = 148 mobile workspace deliverables; excludes generated `web-preview/dist`.)*

---

## 16. Tests Executed & Actual Results (Post-Final Code Edit)

| Check / Suite | Command | Result |
|---|---|---|
| **TypeScript Type Check** | `npm run typecheck` (`tsc --noEmit`) | **PASS** — exit 0, `0` errors |
| **ESLint** | `npx eslint src tests --ext .ts,.tsx --quiet` | **PASS** — exit 0, `0` errors |
| **API Contract Drift** | `npm run check:api-drift` | **PASS** — `OK: generated types match the OpenAPI contract.` |
| **Permission Key Drift** | `npm run check:permissions-drift` | **PASS** — `OK: 306 permission keys match the backend registry.` |
| **Unit, Schema, Component & Responsive Test Suite** | `npx jest --runInBand` | **74 passed, 12 env-gated skipped (`74 of 86`); 1,225 tests passed, 72 skipped (`1,297` total), 0 failed** in `14.853 s` |
| **New Part 2 Screen/Theme/Viewport Tests** | `tests/unit/design/part2-graphite-screens.test.tsx` (included in full Jest run above) | **PASS** — `9/9` passed across Light & Dark + `320×720`, `390×844`, `430×932`, `768×1024` |
| **Vite Production Web Build** | `npx vite build --config vite.web.config.ts` | **PASS** — `2,588` modules transformed (`dist/assets/index-CN3hkO0e.js`, `2,564.31 kB`), built in `6.45 s` |
| **React Native iOS Bundle** | `npx react-native bundle --platform ios --dev false --entry-file index.js --bundle-output /tmp/ios.bundle` | **PASS** — exit 0 (`Done writing bundle output`) |
| **React Native Android Bundle** | `npx react-native bundle --platform android --dev false --entry-file index.js --bundle-output /tmp/android.bundle` | **PASS** — exit 0 (`Done writing bundle output`) |
| **Browser Web Preview QA** | Ephemeral `API_PROXY_TARGET=http://127.0.0.1:4310` Vite `:5199` in Chromium (`browser` subagent) | **PASS** — verified `MethodPicker` (`12px` uniform button spacing), `PhoneInputScreen` (`0` horizontal overflow at `320×720`), `AccountFlowScreen` (`320×720` Create/Recovery), `EmailInput`/`Password` (`320×720`), `430×932`, `768×1024` centered column (`0` console errors, `0` failed requests) |

- **Skipped Suites (`12` env-gated integration suites, `72` tests)**: `tests/integration/live-*.test.ts` (`live-account-center`, `live-approvals-ideas`, `live-contract`, `live-part9..16`, `live-tasks-workspace`) — skipped by design when live integration env variables (`MOBILE_API_URL` and seeded QA fixtures) are not set.

---

## 17. Existing Functionality Preserved

- Zero edits to `backend/`, database schemas, or `contracts/api/openapi.json` (`check:api-drift` green).
- Zero edits to auth/OTP provider flows (`IntellixAPI` / WhatsApp / Email / Google), session token handling, or MFA/account-link challenge secrecy.
- Zero edits to server-authoritative permission definitions (`check:permissions-drift` `306/306` green) or `scope.epoch` workspace boundary checks.
- Preserved idempotent offline punch queueing (`outboxQueue`), read-only mobile billing behavior, and fail-closed native audio/camera/location adapters.

---

## 18. Known Limitations

- **`AUDIO-MOD-001` (`OPEN / PROPOSED`)**: `AtmpAudioRecorder` and `AtmpAudioPlayer` native TurboModules are not linked in native binaries; mobile recording and native playback fail closed honestly (Web preview supports `<Audio>` playback; voice attachment & transcript UI work).
- **`FONTS-001` (`INFO`)**: `mobile-frontend/assets/fonts/` contains `FONTS.md` without `.ttf` font files; native and Web runtimes fall back cleanly to system sans/mono fonts.
- **`REL-BLK-001` / `UIX-012`**: `mobile-frontend/{ios,android}` directories hold `NATIVE_CONFIG.md` documentation specs only (per project convention prior to native project generation), so native Xcode/Gradle compilation and device hardware testing are outside this repo state.
- **Browser Sandbox Media Constraint**: `page.emulateMedia()` is unsupported in the headless browser QA sandbox, so live Chromium screenshots were captured in dark appearance (`final_step_8.png`, `final_step_32.png`); Light-theme token/component rendering was verified via Jest RNTL (`part1-graphite-screens.test.tsx`, `part2-graphite-screens.test.tsx`, `graphite-v2-ui.test.tsx`).

---

## 19. Proposed Dependencies

None added during Part 1 or Part 2 (`0` unapproved dependencies in `mobile-frontend/package.json`). Future optional native additions remain explicitly `PROPOSED` for owner approval:
- Native audio playback/recording TurboModules (`react-native-audio-recorder-player` / `react-native-track-player` or custom Swift/Kotlin bridges for `AUDIO-MOD-001`).
- Bundling OFL `IBMPlexSans-*` and `JetBrainsMono-*` `.ttf` assets into `mobile-frontend/assets/fonts/`.

---

## 20. Outstanding Physical-Device & Live Environment Verification

The following cannot be verified in Node/Jest/Vite headless Web Preview and remain explicitly required once native iOS/Android builds and live seeded QA accounts are initialized:
1. Physical iOS (`VoiceOver`, Dynamic Type `1.3x`–`2.0x`) and Android (`TalkBack`, Font Scale `1.3x`–`2.0x`) runtime verification on hardware/simulators.
2. Native device GPS geofence, QR camera scanning, biometric/selfie capture, native wheel date pickers (`@react-native-community/datetimepicker`), and haptic hardware actuation.
3. Authenticated live end-to-end device/browser walkthrough across every workspace module (`env`-gated `tests/integration/live-*.test.ts`).

---

## 21. Captured Preview Visual Evidence (Host-Verified)

- **Error / Dark Secondary Button Verification (`390×844`)**: `/Users/muzammil/.gemini/antigravity/brain/fac8aa35-c958-40c3-b15b-edbd5cecfdd9/browser_evidence/59eb3840-cb3f-4e9c-a456-f5c9a06c680d/final_step_8.png`
- **Part 1 Baseline Responsive Capture**: `/Users/muzammil/.gemini/antigravity/brain/fac8aa35-c958-40c3-b15b-edbd5cecfdd9/browser_evidence/21422c44-b8fa-4c0c-87fd-38e6803decc5/final_step_26.png`
- **Part 2 Tablet Auth Verification (`768×1024`, Centered Column & Uniform `12px` Spacing)**: `/Users/muzammil/.gemini/antigravity/brain/fac8aa35-c958-40c3-b15b-edbd5cecfdd9/browser_evidence/59eb3840-cb3f-4e9c-a456-f5c9a06c680d/final_step_32.png`

---

## 22. Final Acceptance Checklist

- [x] Unified Graphite 2.0 Light & Dark semantic tokens reconciled (`tokens.ts`, `theme.ts`, `typography.ts`)
- [x] `UIX-027` (`HrmsDirectoryScreen` dark mode + tablet layout) & `UIX-028` (`TodayAttendanceCard` hero contrast + flat surface) resolved
- [x] `AUTH-UI-320` (`PhoneInput` / `OtpInput` `320px` overflow & `MethodPicker` vertical spacing) resolved & visually verified in Chromium
- [x] Deprecated `components/forms.tsx`, `components/workflow.tsx`, and `workspace/ui.tsx` retired (`0` callers in `src/` & `tests/`)
- [x] Minimum `48pt` touch targets enforced across shared controls (`Button`, `Chip`, `Segmented`, `CompletionCircle`, `DateField`, `TimeField`, `IconButton`)
- [x] Tablet `sizes.maxContent` (`720pt`) & `440pt` auth column framing enforced consistently
- [x] Zero raw hex values outside `tokens.ts` & `BrandIcon.tsx` (`grep` verified)
- [x] `typecheck` (0), `eslint` (0 errors), `check:api-drift`, `check:permissions-drift` (306/306), Jest (`74/86` passed, `12` skipped, `1,225` passed), Vite web build, and Metro iOS/Android bundles verified after final code edit
- [ ] Physical iOS/Android device VoiceOver/TalkBack, hardware sensor/audio capture, and seeded `live-*.test.ts` runs (`REL-BLK-001` / `AUDIO-MOD-001`)
