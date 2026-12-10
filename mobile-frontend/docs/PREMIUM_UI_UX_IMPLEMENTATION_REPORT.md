# IntellixBot Mobile — Premium UI/UX Transformation: Implementation Report

Date: 2026-12-05 · Branch: `feat/mobile-app` · Scope: `mobile-frontend/` only (React Native 0.76, Graphite design system).
Decisions: DEC-225 (design system v2), DEC-226 (SVG/icon libraries PROPOSED), DEC-227 (no haptics until an approved module). Known issues: §59 (UIX-001…UIX-010).

The first part of this work (tokens, shared components, shell, Tasks and Location screens) was included in the owner's commit `fc896fd`. The follow-up fixes (filter sheet chips, Panel row placement, My tracking rows, lint ordering, this report and the memory files) are uncommitted.

## 1. What was found (audit)

Audit method: read every file under `src/design`, `src/components`, `src/navigation`, the Tasks, Location Intelligence, Workspace, Auth and Account features; grep across all 37k lines of `src/**/*.tsx` for raw colours, text glyphs used as icons, emoji, uppercase/tracked labels, hex-alpha concatenation, raw `fontSize`, React Native `Text` bypassing the design `Text`, and `Modal` animation; then a signed-in walkthrough in the mobile web preview (before screenshots in `docs/screenshots/premium-ui/before-*.jpg`).

| # | Problem | Where |
|---|---|---|
| A1 | Muted text failed WCAG AA: `textMuted` #9898a6 on #fafafa = 2.7:1 (used for captions, hints, meta, placeholders); dark #6b6b7a on #141415 = 3.5:1 | `src/design/tokens.ts` |
| A2 | Status text on its tinted surface failed AA: warning 3.1:1, success 3.2:1, danger 4.4:1 (light) | `tokens.ts`, `StatusTag.tsx`, `SyncNotice.tsx`, `workflow.tsx` Notice |
| A3 | Dark mode filled buttons: primary label used `textInverse` (#111112 on #6b6bff); destructive was white on #f87171 = 2.8:1 | `design/components/Button.tsx` |
| A4 | Placeholders drawn in `textDisabled` (≈2:1) in 20 files | Tasks detail/editor/structure, Projects tabs |
| A5 | Three separate View-drawn icon sets (tab `Glyph`, Tasks `Icon`, Account `AccountIcon`) plus text glyphs as icons: `›` (ListRow), `▾` (header switcher), `✕` (time tracking, advanced create), `← Back` (4 auth screens) | `design/components/Glyph.tsx`, `features/tasks/workspace/ui.tsx`, `features/account/icons.tsx`, … |
| A6 | Time-entry delete control had no accessibility role or label (screen readers read "✕") | `features/tasks/time/TimeTrackingSection.tsx` |
| A7 | Two different form kits with different field heights, borders, chip shapes (filled vs tinted) and label colours | `components/forms.tsx`, `components/workflow.tsx`, `tasks/workspace/sheets.tsx`, `CreateTaskSheet.tsx` |
| A8 | Generic sheet/toast/icon button lived inside the Tasks feature and were imported by Ideas, Approvals and `components/workflow.tsx` | `features/tasks/workspace/ui.tsx` |
| A9 | Reduce Motion ignored by 15 sliding sheets, the auth stack transitions and `SheetModal` | `CreateTaskSheet`, `EditTaskSheet`, `DeadlinePicker`, `OptionPickerSheet`, `FilesTab` ×2, `CompletionSheet`, `LabelManagerSheet`, `ProjectFormSheet`, `PhoneInput`, `StepUpHost`, `AiTextActionMenu`, `IdeaAiEnhanceSheet`, `QuickIdeaCaptureSheet`, `navigation/AuthNavigator.tsx`, `components/forms.tsx` |
| A10 | Card inside a card: bordered metric tiles inside bordered panels; a zero "Completed" figure shown in success green | `components/charts/MetricCard.tsx`, `features/dashboards/components/HomeDashboard.tsx` |
| A11 | Workspace home: ~30 flat full-width rows with no icons, visually unrelated to the grouped Account screen | `features/workspaces/screens/WorkspaceHomeScreen.tsx` |
| A12 | Location screens: list rows inside padded panels doubled the side padding; section header and segmented control carried their own margins inside padded content; stats were plain text; pull-to-refresh untinted | `features/location-intel/screens/MyTrackingScreen.tsx`, `TeamLocationScreen.tsx` |
| A13 | Tasks home: summary spacing built from `'   '` strings; ad-hoc search input and filter chips; FAB shadow with raw `'#000'`; "Back" as plain text | `features/tasks/views/TasksHomeScreen.tsx` |
| A14 | Swipe "Actions" label white on `textSecondary` (2.4:1 in dark) | `features/tasks/views/TaskRowItem.tsx` |
| A15 | Pressed feedback by opacity only across rows and buttons; no pressed surface token | most `Pressable`s |
| A16 | Hex-alpha string concatenation for tints (`${brandPrimary}1F`) | `navigation/TenantNavigator.tsx`, `components/workflow.tsx` |
| A17 | Fonts: IBM Plex Sans / JetBrains Mono are referenced but not bundled (`assets/fonts/` holds only `FONTS.md`); the web preview rendered every screen in a serif fallback | `assets/fonts/`, `web-preview/index.html` |
| A18 | No haptics infrastructure exists (no `Vibration`/haptics usage anywhere), so none was added | — |
| A19 | Comment reactions are emoji, but they are stored reaction values from the API, not decoration | `features/tasks/detail/CommentsTab.tsx`, `features/projects/tabs/DiscussionTab.tsx` (left as is) |

## 2. Design tokens (DEC-225)

`src/design/tokens.ts`, `theme.ts`, `typography.ts`:

- Contrast: light `textSecondary` #5e5e6c (6.1:1), `textMuted` #71717f (4.6:1); dark `textSecondary` #a6a6b3, `textMuted` #8a8a98 (5.4:1); light semantic text success #15803d, warning #b45309, danger #b91c1c (all ≥4.8:1 on their surfaces).
- New semantic tokens (both schemes): `surfacePressed`, `borderStrong`, `brandFill` / `brandFillPressed` (fills behind white labels; dark #5555f0 = 5.3:1), `brandSubtle` (selected tint), `dangerFill` / `dangerFillPressed`, `skeleton`, `shadow`. Dark `brandPrimary` is now #8080ff (5.5:1 as text on canvas).
- Scales: `spacing` (4pt grid, unchanged values), `radius` roles documented, new `sizes` (touch 44, control 36/44/52, icon 16/20/24, avatar 20–56, fab 56, tabBar 60, maxContent 720), `motion` (120/200/280 ms + pulse; `animation` kept as a deprecated alias), `floatingShadow()` (the only shadow: FAB, toast), typography `labelLg` (16/22) for large buttons.
- Every existing token key is kept, so no screen broke.

## 3. Icons and illustrations (DEC-226)

- No SVG renderer is installed (`react-native-svg` absent; checked `node_modules`). AGENTS.md forbids unapproved libraries, so **`react-native-svg` + `lucide-react-native` (or `phosphor-react-native`) are PROPOSED, not added**.
- Meanwhile one shared set: `src/design/components/Icon.tsx`, 26 View-drawn outline icons at one 1.5pt stroke (search, filter, list, board, plus, more, check, chevrons ×4, arrow-left, close, calendar, clock, pin, bell, user, info, alert, lock, mic, folder, chart, inbox, trash). Decorative and hidden from screen readers; the control carries the label. When the SVG proposal is approved only this file changes.
- `features/tasks/workspace/ui.tsx` re-exports `Icon`/`IconName`, so existing imports work. The tab `Glyph` set and `AccountIcon` stay (they already match the style).
- Illustrations: empty/error/denied/offline states now show a drawn mark in a soft circle (`ScreenState`), not artwork; no emoji and no copyrighted art.
- SVG assets added: **none** (no renderer). PNG/SVG brand art: none.

## 4. Shared components

New in `src/design/components/`: `Icon`, `IconButton` (44pt, pressed tint, active dot so state is not colour-only), `Sheet` + `SheetRow` (grabber, optional row icon, Reduce Motion), `SheetGrabber`, `Toast` (floating shadow), `Skeleton` (`SkeletonBlock`, `SkeletonList`, native-driver pulse, still under Reduce Motion), `Chip` (choice/filter/removable, tinted selection + check mark, 32pt inside 44pt, optional server count), `TextField` (focus ring, error/hint, editable=false state), `SearchField` (leading icon, clear control), `Badge` (`CountBadge` renders nothing at 0, `StatusDot`), `Modal` (RN Modal with Reduce Motion), `ListGroup` (rounded grouped rows) and `RowPlacementContext`.

Updated: `Button` (variants primary/secondary/tertiary/ghost/destructive; sizes 36/44/52 with 44pt slop on sm; leading icon; `fullWidth`; pressed fills instead of opacity; disabled at 45 % keeps the variant), `ListRow` (leading `icon`/`leading`, drawn chevron, pressed surface, `destructive`, placement-aware chrome), `ScreenState` (marks, optional `title`, optional real `action`), `Segmented` (`style` prop, pressed state), `StatusTag` (inherits new contrast), `MetricCard` (quiet fill inside a Panel, zero never coloured), `Panel` (`InPanelContext`).

Old kits route through the new ones: `components/forms.tsx` `Field`→`TextField`, `Chips`→`Chip`, `SheetModal` respects Reduce Motion, `ToggleRow` brand track; `components/workflow.tsx` `Field`/`Chips` likewise, `FormSheet` grabber, `TextAction` pressed tint.

Not built as new components, on purpose: dialogs and destructive confirmations stay on the native `Alert` (platform-correct, accessible); menus are `Sheet` + `SheetRow`; avatars stay the two existing implementations (Tasks initials, Account secure image).

## 5. Navigation shell

- Tab bar: active pill uses `brandSubtle`; Approvals badge uses `brandFill` (server count only).
- Stack headers: 17pt semibold title, no shadow, back arrow without previous title (`headerBackTitleVisible: false`).
- Workspace switcher title: `▾` text replaced by a drawn chevron.
- Auth stack: Reduce Motion turns the slide into an instant change; canvas background.
- `useReducedMotion` moved to `src/design/useReducedMotion.ts` (re-exported from `navigation/`).
- Android Back and iOS swipe-back are unchanged (native stack defaults; every sheet handles `onRequestClose`). Routes, route params, deep links and capability gating were not touched.

## 6. Screens

Changed directly:

| Screen | Change |
|---|---|
| Tasks home | `SearchField`, removable filter `Chip`s, tabular summary line (open / overdue / completed), FAB with `brandFill` + floating shadow, icon Back in Inbox/Archive/Trash, menu rows with icons, denied state via `ScreenState` |
| Task row | due date with calendar mark, pressed surface, selection tint, swipe actions with legible pairs |
| Filter & sort sheet | shared `Chip` (was a filled variant of its own) |
| Create task | due presets as `Chip`, chevrons on picker rows and due date, "More options" chevron (progressive disclosure was already there), placeholders readable |
| Time tracking / advanced create | icon close and labelled delete (A6) |
| Auth (phone, OTP, email, password) | `Back` with arrow icon |
| Workspace home | `ListGroup` sections with icons; unread `CountBadge`; readable column on tablets |
| Home dashboard | metric tiles as quiet fills, no green zeros (via `MetricCard`) |
| My location tracking | rows aligned inside panels, heading + segmented control aligned, distance/journeys/stops/no-data as metric tiles, timeline and visits in a `ListGroup`, tinted refresh |
| Team locations | status filter `Chip`s with server counts, people in a `ListGroup` with status marks (status word still in text), empty states via `ScreenState` |

Inherit the new tokens and components without screen edits (behaviour unchanged): every screen using `Button`, `ListRow`, `ScreenState`, `StatusTag`, `Segmented`, `Panel`, `MetricCard`, `forms.tsx`/`workflow.tsx` kits and the Tasks `Sheet`/`Toast`/`IconButton` — Approvals, Ideas, Projects, Directory/People/Hierarchy, Attendance, Leave, HRMS, Reports, Analytics, Workload, Notifications, Search, Activity, Account/Profile/Settings/Security, Onboarding, Invitations, Billing, AI creator and voice.

Not redesigned screen by screen in this pass (listed honestly; see UIX-003): Task detail layout, Edit task, AI task creator, Voice capture, Approvals detail, Idea detail/convert, Projects tabs, Reports detail, Analytics, Org chart, Onboarding wizard, Help (no Help screen exists in the app).

## 7. Interaction states, motion, accessibility

- Pressed states: surface tint on rows, sheet rows, icon buttons, chips, segmented items, picker rows; fills on buttons.
- Reduce Motion: honoured by 15 sliding sheets (`design/components/Modal`), `Sheet`, `FormSheet`, `SheetModal`, auth stack, skeleton pulse (existing stack animation and section LayoutAnimation already did).
- Haptics: none added — no haptics module exists (DEC-227).
- Accessibility: AA contrast for all body/muted text and status text; selection never colour-only (check mark on chips, dot on active tools, words beside status marks); 44pt targets (sm buttons via slop, chips via hit wrapper, delete control); labels on new controls; `allowFontScaling` stays on (design `Text`), buttons grow with text (`minHeight`, 2 lines).
- Responsiveness: readable column (`sizes.maxContent` 720) on Workspace home and Location screens; sheets capped at 640.

## 8. Files

New: `src/design/useReducedMotion.ts`, `src/design/components/{Icon,IconButton,Sheet,Toast,Skeleton,Chip,TextField,SearchField,Badge,Modal}.tsx`, `docs/PREMIUM_UI_UX_IMPLEMENTATION_REPORT.md`, `docs/screenshots/premium-ui/*.jpg` (9 before, 14 after).

Changed: `src/design/{tokens,theme,typography}.ts`, `src/design/components/{Button,ListRow,ScreenState,Segmented}.tsx`, `src/navigation/{AuthNavigator.tsx,TenantNavigator.tsx,useReducedMotion.ts}`, `src/components/{forms,workflow,Panel}.tsx`, `src/components/charts/MetricCard.tsx`, `src/features/tasks/{workspace/ui.tsx,workspace/sheets.tsx,views/TasksHomeScreen.tsx,views/TaskRowItem.tsx,time/TimeTrackingSection.tsx,editor/CreateTaskSheet.tsx,editor/EditTaskSheet.tsx,editor/advanced/AdvancedCreateSections.tsx,pickers/TaskPickerFields.tsx,pickers/OptionPickerSheet.tsx,detail/{FilesTab,LabelManagerSheet,CompletionSheet,CommentsTab,LocationPanel,ProofPanel}.tsx,deadlines/DeadlinePicker.tsx, views/{TaskTemplatesScreen,ChecklistReviewScreen}.tsx, structure/*, fields/CustomFieldsSection.tsx}` (placeholder colour), `src/features/projects/{tabs/*,screens/ProjectFormSheet.tsx,screens/ProjectsHomeScreen.tsx}`, `src/features/auth/{components/PhoneInput.tsx,components/StepUpHost.tsx,screens/{Password,EmailInput,OtpVerify,PhoneInput}Screen.tsx}`, `src/features/ai/components/AiTextActionMenu.tsx`, `src/features/ideas/components/{IdeaAiEnhanceSheet,QuickIdeaCaptureSheet}.tsx`, `src/features/workspaces/screens/{WorkspaceHomeScreen,WorkspaceHeaderTitle}.tsx`, `src/features/location-intel/screens/{MyTrackingScreen,TeamLocationScreen}.tsx`, `web-preview/index.html` (preview-only font mapping).

Not touched: API clients, schemas, generated contract, capabilities, RBAC, workspace context, offline outbox/sync engine, navigation routes and params, validation, tests.

## 9. Performance

- No new dependencies; bundle unchanged apart from ~1.5k lines of component code.
- Icons are a handful of Views each (same cost as the previous sets). Skeleton pulse uses `Animated` with the native driver and stops under Reduce Motion. Rows render pressed state via the Pressable render-prop (no extra state). `TaskListView` virtualization unchanged.
- No measurement on a device (none exists); web preview felt unchanged.

## 10. Regression and build results (2026-12-05, after the last edit)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx eslint` on the 53 changed files | **0 errors**, 67 warnings (inline-style / missing-return-type; the new ones are the size-dependent geometry in `Icon.tsx`, same pattern as the existing `Glyph.tsx`; the rest are on pre-existing lines) |
| `npm run check:permissions-drift` | OK — 297 keys match |
| `npm run check:api-drift` | OK — generated types match the contract |
| `npx jest --runInBand --silent` | **60 suites passed, 12 skipped (live backend); 1,050 tests passed, 72 skipped, 0 failed** |
| Web preview walkthrough (signed-in, QA backend on :4310 against `task_management_location_intel_test`, Vite on :5181) | sign-in, phone, home, tasks (list, search, filter sheet, create, detail), workspace menu, My tracking, Team locations, light and dark — screenshots in `docs/screenshots/premium-ui/` |

### 10a. Jest

`npx jest --runInBand --silent` with no dev servers running: Test Suites 12 skipped, 60 passed (72 total); Tests 72 skipped, 1,050 passed (1,122 total); 26.5 s. The 12 skipped suites are the live-backend integration suites, which skip without a running test server. No test was changed.

Native builds: **not run** — the repo has no `android/` or `ios/` projects (only `NATIVE_CONFIG.md`). **No device or simulator testing happened.**

## 11. Limitations and follow-ups

- UIX-001: SVG icons/illustrations wait for owner approval of `react-native-svg` + an icon set (DEC-226).
- UIX-002: IBM Plex Sans / JetBrains Mono font files are not bundled; native builds fall back to system fonts until they are added (FONTS.md).
- UIX-003: screens listed in §6 "not redesigned" only inherit the system; each needs its own pass (task detail first).
- UIX-004: ~140 raw `fontSize` values and 10 files using React Native `Text` directly remain (mostly Tasks detail/editor); moving them to variants needs per-screen visual checks.
- UIX-005: web preview only: native-stack back arrow is invisible and inputs show the browser's focus outline; inactive tabs miss an emulated colour-scheme change until reload. Not native behaviour, not verified on devices.
- UIX-006: haptics need an approved module (DEC-227).
- UIX-007: no device/simulator, VoiceOver/TalkBack or largest-text pass was possible.
- UIX-008: QA backend returned 500 for today's attendance during the walkthrough (backend build vs test DB, not UI).
- UIX-009: the auth logo image does not load in the preview (branding URL), pre-existing.
- UIX-010: comment reaction emoji are API data and were kept.

---

## 12. Full-App Graphite v2 Pass & Progressive Disclosure Completion (2026-12-09)

Following the 2026-12-05 foundation (`fc896fd`), all remaining feature modules (`tasks`, `projects`, `ideas`, `ai`, `attendance`, `location-intel`, `hrms`, `leave`, `approvals`, `notifications`, `directory`, `people`, `invitations`, `reports`, `analytics`, `workload`, `billing`, `daily`, `workspaces`, `dashboards`, `account`, `auth`) and shared UI kits (`src/design/**`, `src/components/**`, `src/navigation/**`, `src/screens/SignedOutScreen.tsx`) were upgraded across Phases 0–7 (**159** changed/new paths inside `mobile-frontend/`, zero changes to `package.json`, backend code, or API schemas).

### 12.1 Key Architectural & UX Changes Completed

- **Unified Graphite v2 & WCAG AA Contrast (UIX-004 resolved):**
  - Eliminated all direct `'react-native'` `Text` imports across `src/features/`, `src/screens/`, and `src/navigation/`.
  - Reduced explicit `fontSize:` overrides from ~143 to `5` intentional chrome/PIN entries (`PhoneInput`, `OtpInput`, tab header/bar/badge sizing in `TenantNavigator.tsx`).
  - Migrated all form `<TextInput>` fields to `<TextField>` and search inputs to `<SearchField>` (retaining raw `<TextInput>` only inside specialized masked `PhoneInput.tsx` and PIN `OtpInput.tsx`).
  - Replaced dark-mode `tokens.brandPrimary` + white label pairs on filled buttons/badges/toggles/checkboxes/tabs with `tokens.brandFill` + `tokens.textOnBrand` or `tokens.brandSubtle` + `<Chip>`.
- **New Shared Primitives & Adapters:**
  - Expanded [`src/design/components/Icon.tsx`](../src/design/components/Icon.tsx) (`edit`, `copy`, `share`, `eye`, `eye-off`, `download`, `upload`, `shield`, `users`, `layers`, `sliders`, `pause`, `play`, `stop`, `sparkles`, `refresh`, `star`, `external-link`, `building`, `check-circle`, `trash`, `inbox`, etc.) behind the `DEC-226` zero-dependency vector adapter.
  - Added [`Disclosure.tsx`](../src/design/components/Disclosure.tsx) (`<MoreOptionsToggle>`), [`ActionMenuSheet.tsx`](../src/design/components/ActionMenuSheet.tsx) (`<ActionMenuSheet>` and `<ConfirmActionSheet>`), [`FloatingActionButton.tsx`](../src/design/components/FloatingActionButton.tsx) + safe-area `Toast` clearance coordination (`useToastBottomClearance`), [`DateTimePickerSheet.tsx`](../src/design/components/DateTimePickerSheet.tsx) (visual calendar, preset chips, `TimePickerSheet`, `SearchableSelectSheet`), and fail-closed [`hapticsAdapter.ts`](../src/infrastructure/haptics/hapticsAdapter.ts).
- **Navigation, Workspace Home & Dashboards:**
  - Consolidated bottom tabs in [`TenantNavigator.tsx`](../src/navigation/TenantNavigator.tsx) cleanly around primary routes (`Home`, `Tasks`, `Approvals` with live `CountBadge`, `Attendance`, `Hub`) while putting Search, Notifications Bell, and Account Access in the header chrome; upgraded `WorkspaceSwitcherSheet.tsx` reorder/search controls and `WorkspaceHomeScreen.tsx` + `HomeDashboard.tsx` with categorized Quick Access tiles, `"More workspace tools"` / `"More dashboard insights"`, and `<SkeletonList>`/`<SkeletonBlock>` loaders.
- **Tasks, Projects, Ideas & AI (UIX-003 resolved):**
  - `TasksHomeScreen`: Decluttered toolbar into expandable search + Filter + `More` (`⋯`) view sheet; preserved `+` FAB visibility above toasts.
  - `CreateTaskSheet` & `EditTaskSheet`: Promoted `Manual | AI Text | Voice` selector to top, fixed top safe-area insets, and moved secondary metadata/rules/dependencies under `<MoreOptionsToggle>`.
  - `TaskDetailScreen`, `ProjectsHomeScreen`, `ProjectDetailScreen`, `OverviewTab`, `QuickIdeaCaptureSheet`, `AiDraftCard`, `AiTaskCreatorScreen`: Eliminated raw `JSON.stringify` share dumps, enum/glyph leaks (`● REC`, `({processingState})`, `☑`/`☐`), inline notification switch walls, and contrast issues; moved secondary project settings/reports/custom-permissions and AI credits/tools into sheets and `<MoreOptionsToggle>`.
- **Attendance, Field Duty & Location Intelligence:**
  - Fixed `TeamAttendanceScreen` tab leakage so `Daily` filters/KPIs/queues render strictly inside `viewTab === 'DAILY'`, collapsed multi-row filter walls into a Filter `<Sheet>`, upgraded verification modal to `<Sheet>`, and validated `>= 3`-char review notes.
  - Decluttered `TodayAttendanceCard` around live timers + primary Punch CTA + Break category `<Sheet>`, tucking work mode switches, retry methods, consent toggles, and trusted-device details behind `"More options"`; added human before/after diffs via [`snapshotDiff.ts`](../src/features/attendance/snapshotDiff.ts) and GPS-first Field Duty coordinate capture.
  - Updated `MyTrackingScreen` & `TeamLocationScreen` with `Tracking Policy & Privacy` disclosures, search, and member detail `<Sheet>`.
- **HRMS, Leave, Approvals, Notifications, Directory, Reports, Analytics, Account & Auth:**
  - Grouped `HrmsHomeScreen` routes + Quick Actions (`Apply Leave`, `My Payslips`, `My Shifts`, `Submit Expense`), lazy-loaded `HrmsShiftsScreen` per active tab, unified Entry-point hints between Leave & HRMS Leave, separated `HrmsHelpdeskScreen` grievances with explicit anonymous toggle, fixed hardcoded `+7d` transfer date (`HrmsManagerHubScreen`), camelCase `bankAccountNumber` prompt (`HrmsSelfServiceScreen`), and instant `"Tap to ack"`/`"Reject"` mutations via `<ConfirmActionSheet>` preview sheets across Documents, Policies, Performance, Onboarding, Learning/Assets, Expenses, Employee Profile, and Approvals.
  - Added `accessibility*` attributes across all **18/18** `src/features/hrms/screens/*.tsx` files.
  - Eliminated option/confirm `Alert.alert` menus across Notifications, Directory, People, Invitations, Daily/Saved Views, Approvals, and Account (leaving only `5` system alert dialogs in `AssigneeSheet`, `openAcrossWorkspaces`, and `TenantNavigator` deep-link guards).

### 12.2 Verification Results (2026-12-09, Post-Final Edit)

| Check | Result |
|---|---|
| `npm run typecheck` | **0 errors** |
| `npx eslint src tests --ext .ts,.tsx --quiet` | **0 errors** |
| `npm run check:api-drift` | **OK** (`generated types match the OpenAPI contract`) |
| `npm run check:permissions-drift` | **OK** (`306` permission keys match backend registry) |
| `npm test -- --runInBand` | **66 passed, 12 pre-existing env-gated skipped (78 total); 1,117 passed, 72 skipped (1,189 total)** in 5.998 s (includes `tests/unit/design/graphite-v2-ui.test.tsx` `12/12`) |
| `npx vite build --config vite.web.config.ts` | **0 errors** (`2,579` modules, `5.61 s`, `2,484.63 kB` / `708.44 kB` gzip; temporary output cleaned) |
| Live Vite Web Preview (`http://127.0.0.1:5173/`, `390x844`) | **Verified** (`0` console JS errors; `<ScreenState kind="error">` renders `2` `<svg>`s + functional `"Try again"` button on `MethodPickerScreen`) |
| Metro `v0.81.5` release bundle (`ios`) | **0 errors** (`5.9M`, `4` assets, temporary output cleaned) |
| Metro `v0.81.5` release bundle (`android`) | **0 errors** (`5.9M`, `6` assets, temporary output cleaned) |

### 12.3 Owner-Approved Native Packages, Brand SVGs, Dashboard Customization & Remaining Scope (DEC-325)

Approved and wired (`mobile-frontend/package.json`) behind web/Jest-safe shims and `src/infrastructure/native/turboModule.ts` linking guards:

- **DEC-226 (`APPROVED & IMPLEMENTED`)**: `react-native-svg@15.11.2` + `lucide-react-native@0.475.0` — migrated all **57** icons in `Icon.tsx`, **8** tab glyphs in `Glyph.tsx`, all **14** roles in `features/account/icons.tsx`, `ScreenState.tsx` double-ring artwork, `DonutChart.tsx`, `LineChart.tsx`, `BarChart.tsx`, and new `Sparkline.tsx`; added official brand vector SVGs (`BrandIcon.tsx`: Google, WhatsApp, Microsoft, Slack) + `Button.leading` prop wired onto `MethodPickerScreen`.
- **Dashboard Customization & Microinteractions**: Added `useDashboardPrefs.ts` & `"Customize home"` sheet in `HomeDashboard.tsx` (show/hide, reorder `up/down`, expand insights default, reset to default, link to workspace widget layout), added `InPanelContext.Provider` & `Chip` perspective selector in `DashboardScreen.tsx` (eliminating card-inside-card borders), added reduced-motion-aware `ProgressBar` animation (`return () => animation.stop()`), and replaced remaining `‹ Prev` / `Next ›` text glyphs in `AttendanceHistoryScreen.tsx` with `IconButton`s.
- **MOB9-006 (`APPROVED & IMPLEMENTED`)**: `@react-native-community/datetimepicker@8.1.1` — integrated via `isNativeDateTimePickerAvailable()` & `<NativeSystemPickerRow>` inside `DateTimePickerSheet.tsx` (`InlineCalendarGrid` / `CalendarPickerSheet` / `TimePickerSheet` / `DeadlinePicker`), keeping visual calendar & presets active on Web/unlinked shells.
- **DEC-132 (`APPROVED & IMPLEMENTED`)**: `@react-native-documents/picker@10.1.7` — wired in `filePicker.ts` (and browser `<input type="file">` shim `web-preview/shims/documentPicker.ts`), failing closed (`FILE_PICKER_UNAVAILABLE`) only when native `RNDocumentPicker` and Web DOM are both absent.
- **DEC-227 (`APPROVED & IMPLEMENTED`)**: `react-native-haptic-feedback@2.3.4` — wired in `hapticsAdapter.ts` (and `navigator.vibrate` Web shim `web-preview/shims/hapticFeedback.ts`).
- **Remaining Deferred (`REL-BLK-001` / `UIX-007`)**: Per owner confirmation, `mobile-frontend/ios/` and `mobile-frontend/android/` remain `NATIVE_CONFIG.md` specs without Xcode/Gradle binaries; physical device VoiceOver, TalkBack & Dynamic Type (`1.3x`–`1.5x`) visual checks wait until native projects are initialized.
