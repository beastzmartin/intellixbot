# Intellix.Bot Mobile Dashboard & Widget Library (canonical)

> `CANONICAL` (`DEC-326`). Defines the Home dashboard and every widget allowed on it.
> **Data rule:** a widget is `VERIFIED` only when its data comes from an endpoint the mobile app already calls (or that is in `contracts/api/openapi.json` with a known response shape). Anything else is `PROPOSED` and must not ship with sample, hardcoded or client-invented figures (`ANTI_AI_SLOP_RULES` S13).
> Visual tokens: [`MOBILE_DESIGN_SYSTEM.md`](MOBILE_DESIGN_SYSTEM.md). Components: [`MOBILE_COMPONENT_STANDARDS.md`](MOBILE_COMPONENT_STANDARDS.md).

## 1. What exists today

| Piece | File | Status |
|---|---|---|
| Workspace Home (quick access tiles, module-gated) | `features/workspaces/screens/WorkspaceHomeScreen.tsx` | `IMPLEMENTED` |
| Home dashboard sections `glance`, `attendance`, `needs_you`, `insights` (reorder/hide, persisted per account + workspace) | `features/dashboards/components/HomeDashboard.tsx`, `features/dashboards/useDashboardPrefs.ts` | `IMPLEMENTED` |
| Home data | `features/dashboards/useHomeDashboard.ts`, `features/dashboards/api.ts` (`GET /workspaces/{id}/dashboard-summary`, `GET /me/tasks?filter=upcoming`) | `IMPLEMENTED` |
| Server-configured dashboards (`KPI_CARD`, `BAR_CHART`, `DONUT_CHART`, `APPROVAL_QUEUE`) | `features/dashboards/components/DashboardWidget.tsx`, `POST /dashboards/{id}/query` | `IMPLEMENTED` |
| Full dashboard screen (perspective chips) | `features/daily/screens/DashboardScreen.tsx` | `IMPLEMENTED` |
| Action center (snooze/dismiss) | `features/daily/screens/ActionCenterPanel.tsx` (`/workspaces/{id}/dashboards/action-center`) | `IMPLEMENTED` |

Server dashboards are resolved by the backend per role/modules (`resolveDashboardsForContext` in `backend/src/modules/user-context`). The mobile client renders what the server resolves; it does not invent its own role dashboards.

## 2. Home dashboard layout (target)

Order top → bottom on a 390 × 844 phone. Every block is permission- and module-gated; hidden blocks leave no gap.

1. **Header** (tab root): workspace switcher title, search, notifications (count), avatar. No greeting banner (S5). An optional one-line date/greeting `bodySm` secondary.
2. **Hero metric** (one): the person's most important number, chosen by capability:
   - Attendance enabled + person has attendance → today's worked time (Attendance today widget, hero variant).
   - Else tasks → "Due today" / "Overdue" from task summary.
3. **Needs you** (`needs_you`): Approvals widget (count + top 3), action-center items, announcements. Hidden when empty (not an empty card).
4. **Today at a glance** (`glance`): Task summary compact stats (≤ 4) + Deadline countdown (next 3).
5. **Attendance** (`attendance`): Attendance today card (check-in/out, timer, break) when the module and capability allow.
6. **Insights** (`insights`, collapsed by default per prefs): Ring/gauge for completion, Distribution, Workload (managers), Weekly activity.
7. **Quick actions**: module-gated shortcuts (existing quick tiles), max 6, one row of icons + labels or a 3×2 grid.

Spacing 32 between blocks, 16 inside. Widgets sit on `surfaceSecondary` (radius 12) with no border and no shadow; the hero is graphite (radius 16).

Personalisation: reorder/hide via the existing "Customize home" sheet. New widgets register a `HomeSectionId` only if they are a section, otherwise they live inside an existing section.

## 3. Common widget contract

Every widget below defines the same fields. Shared requirements:

- **Container:** `Panel` / `surfaceSecondary`, radius 12, padding 16, `SectionHeader` (title + optional "See all").
- **States:** loading (shape skeleton), empty (one line + action if allowed), error (inline retry row, does not break the dashboard), partial (show what loaded), offline (cached values + "Updated X ago"), permission denied/module off (widget not rendered).
- **A11y:** the widget is one logical group with a heading; every chart has a text alternative; tap targets 48.
- **Responsive:** phones 320–430 pt single column; ≥ 600 pt (tablet/web preview) widgets may sit two per row inside `maxContent`.
- **Refresh:** pull-to-refresh on the dashboard refetches all widgets; each widget refetches on focus only when its data is older than 60 s.

## 4. Widget library

Legend: data source `VERIFIED` = consumed by mobile today; `CONTRACT` = in OpenAPI, not yet consumed (response shape must be confirmed before use); `PROPOSED` = no endpoint, backend work needed.

### W1 Metric (stat)
- **Purpose:** one number with label (Total tasks, Active projects, Members).
- **Data:** `GET /workspaces/{id}/dashboard-summary` → `metrics.*`; `GET /me/analytics` → `PersonalAnalytics` (`totalTasks`, `dueTodayCount`, `overdueCount`, `completionRate`, `onTimeRate`, `totalTrackedHours`). `VERIFIED`.
- **Variants:** compact (in `MetricGrid`, 2–4 per row), card, hero (graphite).
- **Interaction:** tap opens the filtered list behind the number (for example overdue → Tasks filtered overdue).
- **Permissions:** `workspace.read` for workspace summary; personal analytics are self-scoped.
- **Component:** `MetricCard` / `HeroMetricCard` (`IMPLEMENTED`).

### W2 Sparkline
- **Purpose:** direction of a metric over recent periods.
- **Data:** `VERIFIED` only for project progress history (`GET /projects/{id}/progress/history`) and attendance days (`fetchAttendance(scope, {from,to})`, worked minutes per day). Task completion trend per day: `PROPOSED` (no series endpoint; `/me/analytics` returns totals only).
- **Variants:** inline (next to a metric), standalone (with min/max caption).
- **Interaction:** none, or tap to the parent screen.
- **Rule:** never draw a sparkline from fewer than 2 real points; never interpolate missing days as zero (show a gap).
- **Component:** `Sparkline`.

### W3 Segmented progress
- **Purpose:** composition of a total (tasks by status, by priority).
- **Data:** `dashboard-summary.metrics.priorityBreakdown`, `PersonalAnalytics.statusCategoryBreakdown` / `priorityBreakdown`. `VERIFIED`.
- **Variants:** bar with legend; compact (no legend, label row only).
- **Interaction:** tap a legend item → filtered task list.
- **Component:** `ProgressBar` (`segments` prop `IMPLEMENTED`).

### W4 Ring
- **Purpose:** one ratio toward 100% (completion rate, on-time rate).
- **Data:** `metrics.completionRate` (summary), `PersonalAnalytics.completionRate` / `onTimeRate` (nullable → empty state). `VERIFIED`.
- **Variants:** sm 48 (inline), md 72 (widget), lg 120 (detail).
- **Component:** `DonutChart` single-value mode (`IMPLEMENTED` variant).

### W5 Semi-gauge
- **Purpose:** performance against a target where "higher is better" (on-time rate, attendance punctuality).
- **Data:** `PersonalAnalytics.onTimeRate` `VERIFIED`. Attendance punctuality: `CONTRACT` (`/workspaces/{id}/hrms/analytics/attendance-utilization`, shape unconfirmed). Targets: only when the server provides one; otherwise no target tick.
- **Component:** `SemiGauge` `IMPLEMENTED`.

### W6 Bars
- **Purpose:** compare a few categories or periods.
- **Data:** server dashboard `BAR_CHART` widget via `POST /dashboards/{id}/query` `VERIFIED`; workload per person (`dashboard-summary.projectWidgets.employeeWorkload`) `VERIFIED`.
- **Variants:** vertical (≤ 7 bars, periods), horizontal (≤ 8 rows, names).
- **Component:** `BarChart`.

### W7 Distribution
- **Purpose:** share of a whole across ≤ 5 categories.
- **Data:** server `DONUT_CHART` (`DistributionWidgetDataSchema`: `priorities`, `categories`) `VERIFIED`.
- **Rule:** > 4 categories → top 4 + "Other". Legend with counts and percentages.
- **Component:** `DonutChart`.

### W8 Attendance today
- **Purpose:** check in/out, live work and break timers, today's status.
- **Data:** `useTodayAttendance` (`features/attendance/useTodayAttendance.ts`, server-anchored timer `DEC-300`), check-in/out mutations with offline outbox (`DEC-301`), verification combinations (`DEC-302`). `VERIFIED`.
- **Variants:** card (default), hero (graphite, timer as display metric).
- **Interaction:** primary button Check in / Check out; break via sheet; verification flows unchanged.
- **Permissions:** attendance capability + `enabledModules` includes `attendance`.
- **Component:** `features/attendance/components/TodayAttendanceCard.tsx` (keep; restyle only).

### W9 Weekly activity
- **Purpose:** this week at a glance (days worked, hours per day).
- **Data:** attendance week via `fetchAttendance` range `VERIFIED`. Task activity counts via `/workspaces/{id}/activity/counts` `VERIFIED` endpoint (consumed by the activity feed), suitability for a per-day chart must be confirmed before use.
- **Variants:** 7 bars Mon–Sun with today emphasised (graphite bar), or dot row (worked / leave / absent / holiday with icons).
- **Component:** `BarChart`.

### W10 Deadline countdown
- **Purpose:** the next due items and how close they are.
- **Data:** `GET /me/tasks?filter=upcoming` (`fetchUpcomingTasks`) `VERIFIED`. Countdown text is derived from the real `dueAt` in the workspace time zone.
- **Variants:** list of 3 (`TaskRowItem` compact) or single hero ("Due in 2h 15m").
- **States:** overdue items show danger text + icon; nothing due → hidden in `glance` or "Nothing due in the next 7 days".

### W11 Task summary
- **Purpose:** my workload in 3–4 numbers: due today, overdue, active, completed.
- **Data:** `PersonalAnalytics` / `dashboard-summary.metrics`. `VERIFIED`.
- **Interaction:** each number opens the matching filtered list.

### W12 Project health
- **Purpose:** projects at risk.
- **Data:** `GET /workspaces/{id}/projects/summary`, `GET /projects/{id}/overview` `VERIFIED` (progress, status, overdue counts as returned). A composite "health score" is **not** returned by the server → `PROPOSED` (backend); until then show status + progress + overdue count only, never a computed score.
- **Variants:** list of ≤ 3 projects with `ProgressBar`; detail ring on project overview.

### W13 Quick actions
- **Purpose:** jump to modules or create.
- **Data:** none; visibility from capabilities + `enabledModules` (existing `quickTiles` logic in `WorkspaceHomeScreen`). `VERIFIED`.
- **Rule:** max 6; only real destinations (S14). Order: Tasks, Projects, Attendance, Leave/HRMS, Ideas, Team.

### W14 Approvals
- **Purpose:** decisions waiting on me.
- **Data:** `GET /workspaces/{id}/approval-dashboard` (also drives the tab badge) + server `APPROVAL_QUEUE` widget. `VERIFIED`.
- **Interaction:** row → `ApprovalDetail`; approve/reject only inside detail with `ConfirmActionSheet` where the flow already requires it.
- **Permissions:** `approvals.read`.

### W15 Reminders
- **Purpose:** upcoming reminders for me.
- **Data:** reminders exist only per task (`GET /tasks/{taskId}/reminders`); there is no "my upcoming reminders" feed. `PROPOSED` (needs backend endpoint). Do not aggregate by calling per-task endpoints in a loop. Announcements (`GET /me/announcements`, `VERIFIED`) are a different widget (already in `needs_you`).

### W16 Workload
- **Purpose:** who is overloaded (managers).
- **Data:** `GET /workspaces/{id}/workload` `VERIFIED`; `dashboard-summary.projectWidgets.employeeWorkload` `VERIFIED`; capacity via `/workspaces/{id}/workload/capacity` `CONTRACT`.
- **Variants:** horizontal bars per person (active tasks, overdue in danger with icon), top 5 + "See all" → `WorkloadScreen`.
- **Permissions:** workload capability; never shown to members without it.

### W17 Work hours
- **Purpose:** time worked/tracked today and this period.
- **Data:** attendance worked minutes today (`useTodayAttendance`) `VERIFIED`; running task timer `GET /time-tracking/active` `VERIFIED`; total tracked hours `PersonalAnalytics.totalTrackedHours` `VERIFIED`; per-day tracked hours from `/workspaces/{id}/time-entries` `CONTRACT`.
- **Rule:** attendance time and task time are different figures (`DEC-299`, advisory utilisation); label them separately, never add them.

### W18 Timeline
- **Purpose:** what happened today, in order.
- **Data:** workspace activity `GET /workspaces/{id}/activity` `VERIFIED`; attendance sessions/verification timeline (`fetchVerificationTimeline`, `fetchFieldTimelineMobile`) `VERIFIED`; approval stages (`ApprovalStageTimeline`) `VERIFIED`.
- **Variants:** compact (≤ 5 items + "See all" → Activity feed), full (detail screens).
- **Component:** `TimelineItem` (generic `PROPOSED`, approvals version exists).

## 5. Summary table

| # | Widget | Data | Component |
|---|---|---|---|
| W1 | Metric | `VERIFIED` | `IMPLEMENTED` (`MetricCard`, `HeroMetricCard`) |
| W2 | Sparkline | partial (`VERIFIED` project/attendance; tasks `PROPOSED`) | `IMPLEMENTED` |
| W3 | Segmented progress | `VERIFIED` | `IMPLEMENTED` (`ProgressBar` `segments`) |
| W4 | Ring | `VERIFIED` | `IMPLEMENTED` (`DonutChart` single-value mode) |
| W5 | Semi-gauge | `VERIFIED` (onTimeRate) | `IMPLEMENTED` (`SemiGauge`) |
| W6 | Bars | `VERIFIED` | `IMPLEMENTED` |
| W7 | Distribution | `VERIFIED` | `IMPLEMENTED` |
| W8 | Attendance today | `VERIFIED` | `IMPLEMENTED` |
| W9 | Weekly activity | `VERIFIED` (attendance) | `IMPLEMENTED` (`BarChart`) |
| W10 | Deadline countdown | `VERIFIED` | `IMPLEMENTED` (`TaskRowItem`) |
| W11 | Task summary | `VERIFIED` | `IMPLEMENTED` |
| W12 | Project health | partial (score `PROPOSED`) | `IMPLEMENTED` (`ProgressBar`) |
| W13 | Quick actions | n/a | `IMPLEMENTED` |
| W14 | Approvals | `VERIFIED` | `IMPLEMENTED` |
| W15 | Reminders | `PROPOSED` (backend) | `PROPOSED` |
| W16 | Workload | `VERIFIED` | `IMPLEMENTED` (`BarChart`) |
| W17 | Work hours | `VERIFIED` (+ `CONTRACT` per-day) | `PROPOSED` composition |
| W18 | Timeline | `VERIFIED` | `IMPLEMENTED` (`Timeline`) |
