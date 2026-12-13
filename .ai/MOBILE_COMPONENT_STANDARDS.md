# Intellix.Bot Mobile Component Standards (canonical)

> `CANONICAL` (`DEC-326`). Maps every contract name to the component that already exists in `mobile-frontend/src`, or marks it `PROPOSED`.
> **Reuse first.** Before writing UI, find the contract here. If it maps to an existing component, use that component. A new component is created only when the row says `PROPOSED`, and it goes in the folder named in the row.
> Token values: [`MOBILE_DESIGN_SYSTEM.md`](MOBILE_DESIGN_SYSTEM.md). Usage rules: [`MOBILE_UI_UX_RULES.md`](MOBILE_UI_UX_RULES.md).

## 1. Inventory: contract → code

Paths are relative to `mobile-frontend/src/`. "Gap" lists what the current code lacks against the contract.

| Contract | Existing component | Status | Gap / note |
|---|---|---|---|
| ScreenContainer | `design/components/Screen.tsx` (`ScreenContainer`, `Screen`) | `IMPLEMENTED` | Centralises safe area, canvas colour, `maxContent` centring, `KeyboardAvoidingView`, and toast/tab-bar clearance. |
| ScreenHeader | native-stack header + `features/workspaces/screens/WorkspaceHeaderTitle.tsx` (`TenantRootTopBar`, `WorkspaceHeaderTitle`, `WorkspaceModuleBar`, `TenantHeaderActions`) | `IMPLEMENTED` | Two-row root header (`TenantRootTopBar`) mounts 4-layer gated `WorkspaceModuleBar` directly below Workspace pill; `titleScreen` in Home & Attendance. |
| SectionHeader | `design/components/ListRow.tsx` → `SectionHeader` | `IMPLEMENTED` | Supports trailing action ("See all" / "Open"). |
| MetricCard | `components/charts/MetricCard.tsx` → `MetricCard`, `MetricGrid` (`tone: default/danger/success/warning`) | `IMPLEMENTED` | Sans tabular numerals (`tabular-nums`), borderless `surfaceSecondary`, tone colours status value only. |
| HeroMetricCard | `components/charts/HeroMetricCard.tsx` | `IMPLEMENTED` | Primary brand/graphite hero surface (`radius.xl`), `displayLg` value, supporting line, optional `Sparkline` & CTA. |
| CompactStatCard | `MetricCard` (compact usage in `MetricGrid`) | `IMPLEMENTED` via `MetricCard` | Do not create a second component. |
| ProgressRing | `components/charts/DonutChart.tsx` (SVG) | `IMPLEMENTED` | Supports multi-slice donut + single-value ring mode (`value`/`max`/`size`/`label`). |
| PerformanceGauge | `components/charts/SemiGauge.tsx` | `IMPLEMENTED` | SVG semicircle (`sm`/`md`/`lg`), value + optional target tick; clamped 0–max. |
| SparklineChart | `components/charts/Sparkline.tsx` | `IMPLEMENTED` | Requires ≥ 2 real points; no axis; accessible summary text. |
| LineChart / BarChart | `components/charts/LineChart.tsx`, `BarChart.tsx` | `IMPLEMENTED` | Borderless `surfaceSecondary`, sans `tabular-nums`, labels `textSecondary`. |
| SegmentedProgress | `components/charts/ProgressBar.tsx` | `IMPLEMENTED` | Supports single progress bar + stacked multi-segment (`segments`) with accessible legend. |
| RecordCard | `components/RecordCard.tsx` → `RecordCard`, `RecordCardTitle` | `IMPLEMENTED` | Shared outer hairline/surface card frame with isolated sibling `trailing`, `onOverflow` `ActionMenuSheet` trigger, and `footer` action slots (never triggering card `onPress`). |
| TaskRow | `features/tasks/views/TaskRowItem.tsx` → `TaskRowItem` | `IMPLEMENTED` | Uses `AvatarStack` for multi-assignee rows; canvas row background. |
| ProjectCard | `features/projects/screens/ProjectsHomeScreen.tsx` → `ProjectCard` | `IMPLEMENTED` (on `RecordCard`) | Composes `RecordCard` with owner/deadline context, compact `ProgressBar`, and explicit unknown-progress empty state. |
| TimelineItem | `components/Timeline.tsx` + `features/approvals/components/ApprovalStageTimeline.tsx` | `IMPLEMENTED` | Reusable connected timeline rail (`Timeline`) available across Home/Attendance/Approvals. |
| StatusIndicator | `design/components/StatusTag.tsx` (`info/success/warning/danger/neutral`), `design/components/Badge.tsx` → `StatusDot` | `IMPLEMENTED` | Tag always has text; dot always paired with a label. |
| CountBadge | `design/components/Badge.tsx` → `CountBadge` | `IMPLEMENTED` | Hide at 0; cap "99+". |
| AvatarStack | `design/components/Avatar.tsx` (`Avatar`, `AvatarStack`) | `IMPLEMENTED` | Merged duplicate avatars (`account/Avatar.tsx`, `tasks/workspace/ui.tsx`) (`UIX-015` resolved). |
| SegmentedControl | `design/components/Segmented.tsx` → `Segmented` | `IMPLEMENTED` | 2–4 options; > 4 use `Chip` row. |
| FilterChip | `design/components/Chip.tsx` → `Chip` | `IMPLEMENTED` | Filter chip primitive. |
| IconButton | `design/components/IconButton.tsx` | `IMPLEMENTED` | Requires `accessibilityLabel`; 48 target via hitSlop. |
| PrimaryButton / SecondaryButton | `design/components/Button.tsx` (`primary/secondary/tertiary/ghost/destructive`, sizes `sm/md/lg`, `loading`, `leading`) | `IMPLEMENTED` | Do not create wrapper components; use `variant`. |
| FloatingActionButton | `design/components/FloatingActionButton.tsx` | `IMPLEMENTED` | One per screen; clears toast (`useToastClearance`). |
| BottomNavigation | `navigation/TenantNavigator.tsx` (`TENANT_TABS`, `TabIcon`) + `design/components/Glyph.tsx` | `IMPLEMENTED` | Dark-pill active indicator (`surfaceInverse` + `textInverse`), `dangerFill` badge, auto-hide when ≤ 1 tab. |
| ActionSheet | `design/components/ActionMenuSheet.tsx` → `ActionMenuSheet`, `ConfirmActionSheet` | `IMPLEMENTED` | All option menus and destructive confirms. No `Alert.alert` menus. |
| BottomSheet | `design/components/Sheet.tsx` → `Sheet`, `SheetGrabber`, `SheetRow`; `FormSheet` (`components/workflow.tsx`) aligned | `IMPLEMENTED` | `radius['2xl']` top corners, `maxContent` width, `sizes.touch` controls (`UIX-016`). |
| Disclosure | `design/components/Disclosure.tsx` → `MoreOptionsToggle` | `IMPLEMENTED` | Progressive disclosure of advanced fields. |
| EmptyState / ErrorState / PermissionState | `design/components/ScreenState.tsx` (`loading/empty/empty-search/denied/module-off/offline/error`, `onRetry`) | `IMPLEMENTED` | Includes `module-off` state ("Module turned off"). |
| SkeletonLoader | `design/components/Skeleton.tsx` → `SkeletonBlock`, `SkeletonList` | `IMPLEMENTED` | Widget-shaped skeletons compose `SkeletonBlock`. |
| SyncNotice / Offline banner | `components/SyncNotice.tsx`, `screens/OfflineScreen.tsx` | `IMPLEMENTED` | — |
| Toast | `design/components/Toast.tsx` | `IMPLEMENTED` | Uses `tokens.surfaceInverse`. |
| SearchField | `design/components/SearchField.tsx` | `IMPLEMENTED` | — |
| Notice / FlatSection / ChipGroup / ToggleRow / ActionSheetModal | `components/Notice.tsx` | `IMPLEMENTED` | Graphite 2.0 helper module replacing deprecated `components/forms.tsx` and `components/workflow.tsx` callers (`0` remaining callers in `src/` or `tests/`). |
| CompletionCircle | `design/components/CompletionCircle.tsx` | `IMPLEMENTED` | Task completion checkbox circle (`48pt` vertical touch box + `hitSlop`, `accessibilityRole="checkbox"`, `Icon` check mark). Replaces legacy `tasks/workspace/ui.tsx` import. |
| FormField | `design/components/TextField.tsx` (`TextField`) | `IMPLEMENTED` | `minWidth: 0` flex containment, borderless `surfaceSecondary`, `48pt` height; deprecated `forms.tsx`/`workflow.tsx` retired. |
| DateSelector | `design/components/DateTimePickerSheet.tsx`, `components/DateField.tsx` (`DateField`, `TimeField`) | `IMPLEMENTED` | Flat `surfaceSecondary` / dark `surfaceElevated` rows (`48pt` height, error highlight only on validation failure) + sheet pickers. |
| ListRow / ListGroup | `design/components/ListRow.tsx` | `IMPLEMENTED` | Borderless grouped container on `surfaceSecondary`. |
| Panel | `components/Panel.tsx` (`Panel`, `InPanelContext`) | `IMPLEMENTED` | Borderless `surfaceSecondary` card; prevents nested borders. |
| DashboardWidget | `features/dashboards/components/DashboardWidget.tsx` | `IMPLEMENTED` | Renders server dashboard widget types `KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`. |
| PermissionAwareAction | `access/usePermission.ts` (`usePermission`, `useCapability`) + `access/capabilities.ts` (`evaluateCapability`) | `IMPLEMENTED` (hooks) | A wrapper `<PermissionGate capability="…">` is optional `PROPOSED`; it must call `useCapability`, never re-derive permissions. |
| Text | `design/components/Text.tsx` | `IMPLEMENTED` | Only text component for feature code. |
| Icon / Glyph / BrandIcon | `design/components/Icon.tsx`, `Glyph.tsx`, `BrandIcon.tsx` | `IMPLEMENTED` | See icon guidelines. |

## 2. Contracts

Each contract lists: purpose · required props · variants · states · accessibility · do-not. Props shown are the contract; existing components may name them differently, keep their names.

### ScreenContainer (`IMPLEMENTED`)
- Root of every redesigned full screen (`design/components/Screen.tsx`).
- Props: `scroll: 'none' | 'scroll'`, `refreshing?`, `onRefresh?`, `edges?` (safe-area edges), `keyboardAvoiding?`, `contentContainerStyle?`, `testID`.
- Behaviour: canvas background, horizontal padding (`spacing.base`), `sizes.maxContent` centring, bottom padding clears tab bar + FAB + toast.
- Do not: nest a `ScrollView` inside a `FlatList` (use list header/footer).

### ScreenHeader
- Tab roots: workspace switcher title (`WorkspaceHeaderTitle`) + actions (`TenantHeaderActions`: search, notifications with count, account avatar). Max 3 trailing actions.
- Pushed screens: native back, title `headingMd`, ≤ 2 actions; overflow goes into `ActionMenuSheet`.
- Do not: put filters or tabs into the header; they belong to the content top.

### SectionHeader
- Props: `title`, `actionLabel?`, `onAction?`, `count?`.
- `headingMd` title, trailing `labelMd` brand text action ("See all"). Sentence case.

### MetricCard / CompactStatCard
- Props: `label`, `value` (number | null), `unit?`, `delta?` (`{value, period}` only when the API returns a comparison), `tone?`, `onPress?`.
- Value `displaySm` (card) or `headingMd` (compact), tabular. Label `bodySm` secondary.
- `null` → "—" with label "Not available".
- Tone colours the **value** only for status metrics (overdue → danger when > 0). Zero is neutral.
- A11y: one element: "Overdue, 3 tasks". Pressable cards say where they go.

### HeroMetricCard (`IMPLEMENTED`)
- One per screen (`components/charts/HeroMetricCard.tsx`). Elevated brand/graphite surface, radius `radius.xl`, padding `spacing.lg`.
- Value `displayLg`, supporting caption, optional `Sparkline` trend, optional single action CTA.

### ProgressRing / PerformanceGauge
- Props: `value`, `max`, `label`, `caption?`, `size` (`sm` 48, `md` 72, `lg` 120), `tone`.
- Stroke 6 (sm), 8 (md), 10 (lg); track `surfaceTertiary`; round caps; starts at 12 o'clock (ring) or 9 o'clock (gauge).
- Centre label tabular. Value clamped 0–max; over-target shows the overflow in text, not a second lap.
- A11y: `accessibilityRole="progressbar"` + `accessibilityValue={{min:0,max,now:value}}` + text summary.

### SparklineChart
- Real series only (≥ 2 points). Height 24–40. No axes, no dots except the last point (optional). Stroke 1.5–2.
- A11y: label summarising first, last, min, max ("Completed tasks, 7 days, from 4 to 9").

### SegmentedProgress
- Props: `segments: {value, tone, label}[]`, `total`. Height 6–8, radius 4, 2 pt gaps.
- Legend below with labels and counts (colour is never the only cue).

### TaskRow (`TaskRowItem`)
- Shows: completion control, title (2 lines max), project (optional), due date with overdue state, assignee avatar, priority marker. Max 3 metadata items.
- Swipe actions mirror the `onMore` menu. Selection mode for bulk actions.
- A11y: row label "Task title, due tomorrow, high priority, assigned to Asha"; completion is a separate checkbox element.

### ProjectCard
- Name, status tag, progress (real `progress` field), member avatars, due date. No decorative cover art.

### TimelineItem
- Props: `time`, `title`, `subtitle?`, `status`, `isFirst/isLast`. Rail 2 pt `borderDefault`, node 8–10 pt; status node uses icon + colour.
- Compact: 40–48 pt per item.

### StatusIndicator
- `StatusTag` (text pill on its status surface) or `StatusDot` + text. Map enums to human labels; never show raw enum.

### AvatarStack (`IMPLEMENTED`)
- Unified `Avatar` and `AvatarStack` in `design/components/Avatar.tsx` (max 3 avatars + "+N", circular canvas ring). A11y label lists names/count.

### SegmentedControl (`Segmented`)
- Track `surfaceSecondary`, active thumb `surface` (Light) / `surfaceElevated` (Dark) with `hairlineWidth` subtle border, `radius.md`, `minHeight: 42` item inside `3pt` padding (`48pt` touch target).
- A11y: `accessibilityRole="tab"` per segment with selected state.

### FilterChip (`Chip`)
- Unselected: `surfaceSecondary` fill, `textPrimary`. Selected: `brandSubtle` fill + `brandPrimary` text + check icon (not colour only).
- Height 34 visual inside 48pt (`sizes.touch`) target. Horizontal scroll row; "Clear" chip at the end when any filter is active.

### IconButton
- 20 pt icon in a 40 pt visual / 48 pt target. `accessibilityLabel` mandatory. Pressed: `surfacePressed` circle.

### Buttons (`Button`)
- `primary`: `brandFill` + white. `secondary`: `surface` (Light `#FFFFFF`) / `surfaceElevated` (Dark `#24262B` so buttons stay lifted above `#1A1B1F` `surfaceSecondary` panels) + `textPrimary`. `tertiary`/`ghost`: text-only brand. `destructive`: `dangerFill` + white.
- Heights 36/44/52; full-width in sheets and forms. One primary per view.
- `loading` disables and keeps width. `disabled` uses `textDisabled` and still meets target size.

### BottomNavigation
- See `MOBILE_NAVIGATION_STANDARDS.md` §2.

### ActionSheet / ConfirmActionSheet
- Options as rows with icons; destructive option last, danger text; Cancel always present.
- `ConfirmActionSheet` shows a preview (`snapshotDiff.ts`) before HR/legal/destructive mutations.

### BottomSheet (`Sheet`)
- Grabber, title, content, sticky action bar. Top radius 20 (`radius['2xl']`). Max height 90%. Keyboard-aware.
- Closes by drag, scrim tap, explicit Cancel. Focus moves into the sheet on open and back to the trigger on close.

### EmptyState / ErrorState / Permission state (`ScreenState`)
- Icon (SVG ring art), title `headingSm`, one-line body, ≤ 1 action. Error has `onRetry`. Denied has no retry.

### SkeletonLoader
- Shapes mirror the final layout; pulse within `motion.pulse`; static under reduced motion; `accessibilityLabel="Loading"` once per region.

### SearchField
- Leading search icon, clear button when text present, debounce 250–300 ms before querying, no request for < 2 characters unless the API supports it.

### FormField (`TextField`)
- Label above, helper/error below, error with icon + text. Placeholder never replaces the label. 48 min height.

### DateSelector
- Uses `CalendarPickerSheet` / `TimePickerSheet` (native when `isNativeDateTimePickerAvailable()`), workspace time zone, respects 12H/24H preference.

### PermissionAwareAction
- Visibility from `useCapability(id)`: `allowed` → render; `denied` → hide (or render disabled with reason when the person needs to know it exists); `unresolved` → render nothing until resolved (no flash).
- Never compute permissions from role names on the client. The server still authorises the request; handle `403` with a toast and refresh `/me/context`.

## 3. Rules for new or changed components

1. Primitives in `src/design/components/`, composed/data components in `src/components/`, feature-only pieces in the feature folder.
2. Props are typed (no `any`), with `accessibilityLabel` support and `testID`.
3. Colours from `useTheme()`, sizes from `theme.ts`, text through `Text`.
4. Every component documents its states (default, pressed, disabled, loading, error, selected where relevant).
5. A unit test in `tests/unit/design/` for any new shared component (pattern: `graphite-v2-ui.test.tsx`).
6. Update the inventory table above in the same change.
