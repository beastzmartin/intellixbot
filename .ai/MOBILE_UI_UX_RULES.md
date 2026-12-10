# Intellix.Bot Mobile UI/UX Rules (canonical)

> `CANONICAL` (`DEC-326`). Values (colours, sizes, durations) live only in [`MOBILE_DESIGN_SYSTEM.md`](MOBILE_DESIGN_SYSTEM.md); this file says how to use them.
> Applies to everything under `mobile-frontend/src`. Web has its own docs under `docs/design/`.

## 1. Product principles

1. **Minimal visual complexity, maximum functional intelligence.** Fewer surfaces, stronger hierarchy, more useful information per screen.
2. **Server-authoritative UI.** The backend decides what a person may see and do (`AGENTS.md` §1). The UI hides what the server denies and still handles a `403` gracefully, because hidden ≠ secure.
3. **Real data only.** Every number, chart, badge and status comes from a named API field. No placeholder figures, no demo series, no "coming soon" controls.
4. **One job per screen.** The top of each screen answers "what needs me now?". Everything else is one tap deeper (progressive disclosure: `MoreOptionsToggle`, `Disclosure`, sheets).
5. **Thumb first.** Primary actions sit in the lower half (FAB, sheet buttons, bottom nav). Destructive actions are never the easiest tap.
6. **Preserve behaviour.** A visual change never alters business logic, API calls, permission checks, offline behaviour or analytics. If a redesign needs a behaviour change, it is a separate, approved task.

## 2. ANTI_AI_SLOP_RULES (mandatory)

A screen that breaks any rule below fails design QA regardless of rubric score. Reviewers cite the rule number.

| # | Banned | Do instead |
|---|---|---|
| S1 | Random or decorative gradients (backgrounds, buttons, text, cards) | Flat token surfaces. A gradient is allowed only as a chart area fill of the series colour fading to transparent, ≤ 12% opacity. |
| S2 | Glassmorphism, blur panels, frosted overlays | Solid `surface` + scrim `overlay`. |
| S3 | Neon glow, coloured shadows, outer glows, pulsing halos | The single `floatingShadow()` for floating elements. |
| S4 | Emoji as icons, labels or status (✨ 🚀 ✅ 📊) | Lucide vector icons (`Icon`, `Glyph`). Emoji allowed only as user content (comment reactions stored by the API). |
| S5 | Oversized banners, hero illustrations, welcome cards that push content below the fold | A one-line greeting at most; the first viewport shows real work. |
| S6 | Empty giant cards (a big rounded box holding one small number or one line) | Size follows content; use a row or a compact stat. |
| S7 | Repetitive card grids (2×N identical tiles for everything) | A grid only for ≤ 4 peer metrics; lists for collections. |
| S8 | Excessive radius (> 20 on non-pill elements) or stacked shadows | Radius scale in the design system. |
| S9 | Random widget colours (each tile its own hue) | Neutral surfaces; accent for interaction; status colours for status only. |
| S10 | Meaningless badges ("New", "Beta", "Pro", "AI ✨", counts of zero) | A badge only for a real server count > 0 or a real state. |
| S11 | Nested cards (card inside card inside panel) | One surface per widget; group with spacing and hairlines (`InPanelContext` exists for this). |
| S12 | Compressed web dashboards (desktop tables and 6-column grids squeezed onto a phone) | Mobile-first layouts: one column, rows, horizontal scrollers only for peer chips/metrics. |
| S13 | Fake charts, hardcoded analytics, sample series, random sparklines, invented trends or percentages | Charts only from API data; empty/insufficient-data state otherwise. Mark the widget `PROPOSED` if no endpoint exists. |
| S14 | Placeholder buttons (actions that do nothing, "Coming soon", disabled forever) | Remove the control until the feature ships. |
| S15 | Generic copy ("Supercharge your productivity", "Unlock insights", "Welcome back, champion!") | Plain, specific copy: what it is, what happens on tap. |
| S16 | Excessive animation (bouncing, parallax, looping, entrance animations on every card) | Motion only to show cause and effect, within the token durations. |
| S17 | Inconsistent spacing (off-grid values, mixed paddings on siblings) | 4-pt grid steps only. |
| S18 | Inconsistent icon sizes / stroke weights in one view | Icon size scale and one stroke weight (`MOBILE_SVG_ICON_GUIDELINES.md`). |
| S19 | Uppercase, letter-spaced micro labels as decoration | Sentence case `labelSm`. |
| S20 | Raw enum values or JSON on screen (`IN_PROGRESS`, `{...}`) | Human labels via a mapping function. |
| S21 | Decorative dividers, double borders, outline + fill + shadow on one element | One boundary treatment per element. |
| S22 | Colour as the only signal | Icon / text / shape alongside colour. |

## 3. Layout and density

- One column on phones. Section order on every screen: **status → needs-action → content → secondary tools**.
- First viewport (390 × 844) must show at least one actionable item or the primary content; headers + greeting take ≤ 25% of the height.
- Rows: min height 48; title `headingSm` or `bodyLg`, secondary line `bodySm` `textSecondary`, trailing metadata `labelSm`.
- Show at most 3 metadata items per row; the rest goes to the detail screen.
- Lists over ~20 items or unbounded lists use a virtualised list (`FlatList` / `SectionList`); `ScrollView` + `.map` is only for short, bounded content (see §8).
- Horizontal scrollers: peer filters/chips and ≤ 6 compact metrics only. Never horizontal scroll for primary content.
- Tablets / web preview: content is centred at `sizes.maxContent`; do not stretch rows to full width.

## 4. Copy rules

- Sentence case for titles, buttons, tabs and labels.
- Buttons say the outcome: "Check in", "Approve leave", "Create task". Not "Submit", "OK", "Proceed".
- Empty states say what is missing and the one next step: "No tasks due today. Create a task".
- Errors say what happened and what to do, never raw server text or codes: "Couldn't load tasks. Check your connection and try again." RFC 7807 `detail` may be shown when it is human-written by the backend.
- Numbers with units and context: "3 overdue", "6h 20m today", "82% on time this month".
- Dates and times through `src/components/dates.ts` (workspace time zone, 12H/24H preference).
- Hindi/English strings through `src/i18n` (`DEC-303`); new strings get keys, not inline literals, when the screen is already localised.

## 5. Required screen states

Every screen (and every widget) implements all states that can occur. A missing state is a QA failure.

| State | Behaviour | Component |
|---|---|---|
| Initial loading | Skeleton matching the final layout; no spinner-only screens for lists | `Skeleton` / `SkeletonList` |
| Refreshing | Pull-to-refresh tinted `brandPrimary`; content stays visible | `RefreshControl` |
| Empty | Icon + one line + one action (if the person may act) | `ScreenState kind="empty"` |
| Filtered empty | "No results for these filters" + "Clear filters" | `ScreenState` variant |
| Partial data | Render what loaded; failed sections show an inline retry row, not a full-screen error | inline `ScreenState` |
| Offline | Cached data with `SyncNotice`; queued mutations show pending state | `SyncNotice`, `OfflineScreen` |
| Error | Human message + "Try again" | `ScreenState kind="error" onRetry` |
| Permission denied | Explain without exposing internals; no retry loop; offer a path back | `ScreenState` (denied) |
| Module disabled | Hide entry points; deep link lands on a "not available in this workspace" state | `ScreenState` |
| Mutation in flight | Button loading state, control disabled, no double submit | `Button loading` |
| Mutation success | Toast or inline update; optimistic only where the offline engine already supports it | `Toast` |
| Mutation failure | Toast with reason + retry; optimistic changes rolled back | `Toast` |
| Stale scope (workspace switched) | Late responses dropped (already done by scope epochs) | `contextStore` |

## 6. Interaction

- **Press feedback:** pressed surface (`surfacePressed`) or a scale of 0.98 within the press duration; never opacity-only on rows.
- **Haptics:** through `hapticsAdapter.ts` only (fail-closed). Light impact on toggle/complete, success notification on confirmed mutation, warning on destructive confirm. No haptics on scroll or navigation.
- **Gestures:** pull-to-refresh on lists; swipe actions on task rows only where `TaskRowItem` already supports them, always mirrored by a visible action (swipe is never the only way). Sheets close by drag-down, scrim tap and a visible close/cancel.
- **Confirm before destructive or HR/legal mutations** with `ConfirmActionSheet` (preview of the change).
- **Forms:** labels above fields, inline validation after blur, the keyboard never covers the focused field or the submit button (`KeyboardAvoidingView` / sheet keyboard handling), the submit button is in the thumb zone.
- **Long-running actions** (report generation, AI drafts): show progress and keep the screen usable.

## 7. Motion

Durations from the design system §9. Rules:
- Animate opacity and transform only (no layout-thrashing height animations on long lists).
- Charts draw in once on first load; refreshes cross-fade values, no redraw from zero.
- Numbers may count up only on first display and only ≤ 500 ms; never on every refresh.
- Reduced motion: skip the animation entirely (`useReducedMotion()`).
- No looping animation except skeleton pulse and an active-timer tick.

## 8. Performance

- Virtualise unbounded lists (`FlatList`/`SectionList` with stable `keyExtractor`, `getItemLayout` for fixed rows, `initialNumToRender` ≈ one viewport).
- Memoise row components and pass stable callbacks.
- Charts: precompute paths in `chartMath.ts`; at most ~60 points per series on a phone (downsample on the client only for display, never alter values).
- Images and avatars: fixed size, cached; no full-resolution images in lists.
- Lazy-load secondary tabs (pattern already in `HrmsShiftsScreen`).
- No work on the JS thread during scroll (no `setState` in `onScroll` without throttling).
- Target: first meaningful content < 1 s from cache, interaction response < 100 ms, 60 fps scroll on mid-range Android.

## 9. Data honesty

- Each metric shows its scope when not obvious ("This workspace", "Last 30 days", "My tasks").
- A percentage has a denominator available (tap or accessible label: "82% — 41 of 50").
- Stale data shows its age when offline ("Updated 12 min ago").
- If the server returns `null` for a value, show "—" with an accessible label "Not available", never 0.

## 10. Change discipline for agents

- Reuse an existing component before writing a new one (`MOBILE_COMPONENT_STANDARDS.md`).
- A new shared component goes in `src/design/components/` (primitives) or `src/components/` (composed), never inside a feature if a second feature will need it.
- No new dependency without owner approval; propose it as `PROPOSED` in `.ai/DECISIONS.md`.
- Run the design QA checklist (`MOBILE_DESIGN_QA.md`) and record evidence before claiming a UI task is done.
