# Intellix.Bot Mobile Component Standards (canonical)

> `CANONICAL` (`DEC-326`). Maps every contract name to the component that already exists in `mobile-frontend/src`, or marks it `PROPOSED`.
> **Reuse first.** Before writing UI, find the contract here. If it maps to an existing component, use that component. A new component is created only when the row says `PROPOSED`, and it goes in the folder named in the row.
> Token values: [`MOBILE_DESIGN_SYSTEM.md`](MOBILE_DESIGN_SYSTEM.md). Usage rules: [`MOBILE_UI_UX_RULES.md`](MOBILE_UI_UX_RULES.md).

## 1. Inventory: contract → code

Paths are relative to `mobile-frontend/src/`. "Gap" lists what the current code lacks against the contract.

| Contract | Existing component | Status | Gap / note |
|---|---|---|---|
| ScreenContainer | none shared; each screen composes `SafeAreaView`/`ScrollView`/`FlatList` itself | `PROPOSED` → `design/components/Screen.tsx` | Centralise safe area, canvas colour, horizontal padding (16/20), `maxContent` centring, `RefreshControl` tint. |
| ScreenHeader | native-stack header + `features/workspaces/screens/WorkspaceHeaderTitle.tsx` (`WorkspaceHeaderTitle`, `TenantHeaderActions`) | `IMPLEMENTED` (tab roots) | Large in-content title (`titleScreen`) for root screens is `PROPOSED`. |
| SectionHeader | `design/components/ListRow.tsx` → `SectionHeader` | `IMPLEMENTED` | Must support a trailing "See all" text action. |
| MetricCard | `components/charts/MetricCard.tsx` → `MetricCard`, `MetricGrid` (`tone: default/danger/success/warning`) | `IMPLEMENTED` | Tabular numerals `PROPOSED`; tone colours the value only when it carries status. |
| HeroMetricCard | none | `PROPOSED` → `components/charts/HeroMetricCard.tsx` | Graphite (`surfaceInverse`) card, `displayLg` value, one supporting line, optional sparkline. One per screen max. |
| CompactStatCard | `MetricCard` (compact usage in `MetricGrid`) | `IMPLEMENTED` via `MetricCard` | Do not create a second component; add a `size="compact"` prop if needed. |
| ProgressRing | `components/charts/DonutChart.tsx` (SVG) | `IMPLEMENTED` (as donut) | Single-value ring mode (value/total, centre label) `PROPOSED` as a `DonutChart` variant, not a new file. |
| PerformanceGauge | none | `PROPOSED` → `components/charts/SemiGauge.tsx` | SVG semicircle, value + target tick; only for metrics with a defined max (percentages). |
| SparklineChart | `components/charts/Sparkline.tsx` | `IMPLEMENTED` | Requires ≥ 2 real points; no axis; accessible summary text. |
| LineChart / BarChart | `components/charts/LineChart.tsx`, `BarChart.tsx` | `IMPLEMENTED` | Max 3 gridlines; labels `textSecondary`. |
| SegmentedProgress | `components/charts/ProgressBar.tsx` | `IMPLEMENTED` (single segment, reduced-motion aware) | Multi-segment (stacked status) `PROPOSED` as a `ProgressBar` `segments` prop. |
| TaskRow | `features/tasks/views/TaskRowItem.tsx` → `TaskRowItem` | `IMPLEMENTED` | Reuse everywhere a task is listed (My Work, dashboard, project lists). No forks. |
| ProjectCard | `features/projects/screens/ProjectsHomeScreen.tsx` → local `ProjectCard` | `IMPLEMENTED` (local) | Extract to `features/projects/components/ProjectCard.tsx` when a second screen needs it. |
| TimelineItem | `features/approvals/components/ApprovalStageTimeline.tsx` (approvals only) | `IMPLEMENTED` (feature-local) | Generic `components/Timeline.tsx` `PROPOSED` before reuse in attendance/activity. |
| StatusIndicator | `design/components/StatusTag.tsx` (`info/success/warning/danger/neutral`), `design/components/Badge.tsx` → `StatusDot` | `IMPLEMENTED` | Tag always has text; dot always paired with a label. |
| CountBadge | `design/components/Badge.tsx` → `CountBadge` | `IMPLEMENTED` | Hide at 0; cap "99+". |
| AvatarStack | none; two single avatars exist: `features/account/Avatar.tsx` and `features/tasks/workspace/ui.tsx` (`Avatar`) | `PROPOSED` → `design/components/Avatar.tsx` (one avatar + `AvatarStack`) | Duplicate avatar implementations must be merged first (`UIX-015`). |
| SegmentedControl | `design/components/Segmented.tsx` → `Segmented` | `IMPLEMENTED` | 2–4 options; > 4 use `Chip` row. |
| FilterChip | `design/components/Chip.tsx` → `Chip`; also `Chips` in `components/forms.tsx` **and** `components/workflow.tsx` | `IMPLEMENTED` (duplicated) | Converge on `Chip`; `Chips` duplicates are tech debt (`UIX-016`). |
| IconButton | `design/components/IconButton.tsx` | `IMPLEMENTED` | Requires `accessibilityLabel`; 48 target via hitSlop. |
| PrimaryButton / SecondaryButton | `design/components/Button.tsx` (`primary/secondary/tertiary/ghost/destructive`, sizes `sm/md/lg`, `loading`, `leading`) | `IMPLEMENTED` | Do not create wrapper components; use `variant`. |
| FloatingActionButton | `design/components/FloatingActionButton.tsx` | `IMPLEMENTED` | One per screen; clears toast (`useToastClearance`). |
| BottomNavigation | `navigation/TenantNavigator.tsx` (`TENANT_TABS`, `TabIcon`) + `design/components/Glyph.tsx` | `IMPLEMENTED` (brand-soft pill) | Dark pill active state `PROPOSED` (`MOBILE_NAVIGATION_STANDARDS.md`). |
| ActionSheet | `design/components/ActionMenuSheet.tsx` → `ActionMenuSheet`, `ConfirmActionSheet` | `IMPLEMENTED` | All option menus and destructive confirms. No `Alert.alert` menus. |
| BottomSheet | `design/components/Sheet.tsx` → `Sheet`, `SheetGrabber`, `SheetRow`; legacy `SheetModal` (`components/forms.tsx`), `FormSheet` (`components/workflow.tsx`) | `IMPLEMENTED` | New code uses `Sheet`. |
| Disclosure | `design/components/Disclosure.tsx` → `MoreOptionsToggle` | `IMPLEMENTED` | Progressive disclosure of advanced fields. |
| EmptyState / ErrorState / PermissionState | `design/components/ScreenState.tsx` (`loading/empty/empty-search/denied/offline/error`, `onRetry`) | `IMPLEMENTED` | Add a `module-off` kind `PROPOSED`. |
| SkeletonLoader | `design/components/Skeleton.tsx` → `SkeletonBlock`, `SkeletonList` | `IMPLEMENTED` | Widget-shaped skeletons compose `SkeletonBlock`. |
| SyncNotice / Offline banner | `components/SyncNotice.tsx`, `screens/OfflineScreen.tsx` | `IMPLEMENTED` | — |
| Toast | `design/components/Toast.tsx` | `IMPLEMENTED` | Inverse surface `PROPOSED` with token migration. |
| SearchField | `design/components/SearchField.tsx` | `IMPLEMENTED` | — |
| FormField | `design/components/TextField.tsx` (`TextField`); legacy `Field` in `components/forms.tsx` and `components/workflow.tsx` | `IMPLEMENTED` (duplicated) | New forms use `TextField` (`UIX-016`). |
| DateSelector | `design/components/DateTimePickerSheet.tsx` (`CalendarPickerSheet`, `TimePickerSheet`, `InlineCalendarGrid`, `SearchableSelectSheet` options), `components/DateField.tsx` (`DateField`, `TimeField`) | `IMPLEMENTED` | Native picker when available, sheet fallback. |
| ListRow / ListGroup | `design/components/ListRow.tsx` | `IMPLEMENTED` | Grouped rows on `surfaceSecondary` (`PROPOSED` fill change). |
| Panel | `components/Panel.tsx` (`Panel`, `InPanelContext`) | `IMPLEMENTED` | Prevents nested card borders; keep using it. |
| DashboardWidget | `features/dashboards/components/DashboardWidget.tsx` | `IMPLEMENTED` | Renders server dashboard widget types `KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`. |
| PermissionAwareAction | `access/usePermission.ts` (`usePermission`, `useCapability`) + `access/capabilities.ts` (`evaluateCapability`) | `IMPLEMENTED` (hooks) | A wrapper `<PermissionGate capability="…">` is optional `PROPOSED`; it must call `useCapability`, never re-derive permissions. |
| Text | `design/components/Text.tsx` | `IMPLEMENTED` | Only text component for feature code. |
| Icon / Glyph / BrandIcon | `design/components/Icon.tsx`, `Glyph.tsx`, `BrandIcon.tsx` | `IMPLEMENTED` | See icon guidelines. |

## 2. Contracts

Each contract lists: purpose · required props · variants · states · accessibility · do-not. Props shown are the contract; existing components may name them differently, keep their names.

### ScreenContainer (`PROPOSED`)
- Purpose: the root of every full screen.
- Props: `scroll: 'none' | 'scroll' | 'list'`, `refreshing?`, `onRefresh?`, `edges?` (safe-area edges), `testID`.
- Behaviour: canvas background, horizontal padding 16 (< 400 pt) / 20 (≥ 400 pt), `maxContent` centring, bottom padding clears tab bar + FAB + toast.
- A11y: one `accessibilityRole="header"` title per screen.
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

### HeroMetricCard (`PROPOSED`)
- One per screen. Graphite surface (light scheme) / inverse light surface (dark scheme). Radius 16. Padding 20.
- Value `displayLg`, label `bodyMd` `#C9CCD2`, optional `Sparkline` in accent `#7B93FF`, optional single action.
- Only for the screen's primary figure with a verified data source.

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

### AvatarStack (`PROPOSED`)
- Max 3 avatars + "+N". 24 pt avatars, −6 pt overlap, 1.5 pt canvas-coloured ring. A11y label lists count ("Asha, Ravi and 4 others").

### SegmentedControl (`Segmented`)
- Track `surfaceTertiary`, thumb `surface` with no shadow (or graphite thumb for the primary period switch on dashboards), radius full/8, height 36 + hitSlop.
- A11y: `accessibilityRole="tab"` per segment with selected state.

### FilterChip (`Chip`)
- Unselected: `surfaceSecondary` fill, `textPrimary`. Selected: `brandSubtle` fill + `brandPrimary` text + check icon (not colour only).
- Height 32 visual / 48 target. Horizontal scroll row; "Clear" chip at the end when any filter is active.

### IconButton
- 20 pt icon in a 40 pt visual / 48 pt target. `accessibilityLabel` mandatory. Pressed: `surfacePressed` circle.

### Buttons (`Button`)
- `primary`: `brandFill` + white. `secondary`: `surfaceSecondary` + `textPrimary`. `tertiary`/`ghost`: text-only brand. `destructive`: `dangerFill` + white.
- Heights 36/44/52; full-width in sheets and forms. One primary per view.
- `loading` disables and keeps width. `disabled` uses `textDisabled` and still meets target size.

### BottomNavigation
- See `MOBILE_NAVIGATION_STANDARDS.md` §2.

### ActionSheet / ConfirmActionSheet
- Options as rows with icons; destructive option last, danger text; Cancel always present.
- `ConfirmActionSheet` shows a preview (`snapshotDiff.ts`) before HR/legal/destructive mutations.

### BottomSheet (`Sheet`)
- Grabber, title, content, sticky action bar. Top radius 20 (`PROPOSED`; 16 today). Max height 90%. Keyboard-aware.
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
