# Intellix.Bot Mobile Design Reference (visual direction)

> Status: **`PENDING` — reference image not supplied.**
> The owner's master prompt (2026-12-09) mentioned an attached visual reference image, but no image was attached to the conversation. Nothing below describes the image itself. Agents must not invent what it shows.
> When the image is supplied: save it under `mobile-frontend/docs/screenshots/reference/` (if the owner allows it in the repo), complete §3, and update `.ai/DECISIONS.md` `DEC-326`.

## 1. Direction as described in words by the owner (recorded, not inferred)

- White canvas, soft grey surfaces (`#F5F5F7`), strong black type.
- A controlled electric-blue accent.
- Graphite hero metric widgets.
- Compact dashboards, large numerals.
- Segmented controls, radial gauges, thin charts, compact timelines.
- A dark pill for the active item in the bottom navigation.
- Subtle status backgrounds.
- The reference's automotive content and branding must **not** be copied (no vehicle imagery, terms, logos, or layouts tied to that domain).

## 2. How the description maps to this system

| Described trait | Where it is specified |
|---|---|
| White canvas, grey surfaces, black type | `MOBILE_DESIGN_SYSTEM.md` §3.1 (canvas, surfaceSecondary, textPrimary) |
| Electric-blue accent, controlled | §3.1 primary `#234AFF`; usage limits in `MOBILE_UI_UX_RULES.md` S9 |
| Graphite hero widgets | `surfaceInverse`; `HeroMetricCard` contract (`MOBILE_COMPONENT_STANDARDS.md`); rule T2 |
| Large numerals | type roles "display metric" / "hero"; tabular numerals |
| Segmented controls | `Segmented` contract |
| Radial gauges, thin charts | `MOBILE_SVG_ICON_GUIDELINES.md` §7; widgets W4/W5 |
| Compact timelines | `TimelineItem` contract; widget W18 |
| Dark-pill active nav | `MOBILE_NAVIGATION_STANDARDS.md` §2.2 |
| Subtle status backgrounds | status surfaces §3.1 + AA text shades |

## 3. Image analysis (to complete when supplied)

- [ ] Layout grid and margins observed
- [ ] Type sizes/weights observed vs. §4 scale
- [ ] Widget inventory observed vs. `MOBILE_DASHBOARD_WIDGETS.md` (only widgets with Intellix data sources carry over)
- [ ] Colour sampling vs. tokens (record deltas; tokens change only by decision)
- [ ] Navigation and motion cues
- [ ] Elements explicitly **not** adopted (domain-specific content, branding)

## 4. Translation rules (apply even after the image arrives)

1. Adopt structure and restraint, not content. Every widget must map to an Intellix.Bot data source (tasks, projects, attendance, leave, HRMS, approvals, ideas, reports).
2. A reference value that fails contrast is adjusted, and the adjustment is recorded.
3. A reference pattern that conflicts with an `IMPLEMENTED` behaviour (permissions, offline, auth) loses; behaviour wins.
