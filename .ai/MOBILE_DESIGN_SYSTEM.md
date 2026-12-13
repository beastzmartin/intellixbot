# Intellix.Bot Mobile Design System (canonical)

> **Status:** `CANONICAL` since 2026-12-09 (`DEC-326`). This is the single source of truth for mobile visual design.
> Every agent must read it before it creates, edits, refactors or redesigns mobile UI. Procedure: §11 below. (The matching `AGENTS.md` §5 entry is drafted but not yet applied: owner action, see `.ai/HANDOFF.md` 2026-12-09 "Mobile design governance".)
> Companion docs (each owns one topic; do not copy their content here or there):
>
> | Topic | File |
> |---|---|
> | Tokens, type, spacing, radius, elevation, motion values | **this file** |
> | Product UX rules, `ANTI_AI_SLOP_RULES`, states, copy, performance | [`MOBILE_UI_UX_RULES.md`](MOBILE_UI_UX_RULES.md) |
> | Component contracts mapped to code | [`MOBILE_COMPONENT_STANDARDS.md`](MOBILE_COMPONENT_STANDARDS.md) |
> | Dashboard layout and widget library | [`MOBILE_DASHBOARD_WIDGETS.md`](MOBILE_DASHBOARD_WIDGETS.md) |
> | Per-screen specifications | [`MOBILE_SCREEN_SPECIFICATIONS.md`](MOBILE_SCREEN_SPECIFICATIONS.md) |
> | Bottom nav, headers, stacks, permission-aware navigation | [`MOBILE_NAVIGATION_STANDARDS.md`](MOBILE_NAVIGATION_STANDARDS.md) |
> | Icons, SVG, charts and gauges drawing rules | [`MOBILE_SVG_ICON_GUIDELINES.md`](MOBILE_SVG_ICON_GUIDELINES.md) |
> | Accessibility | [`MOBILE_ACCESSIBILITY.md`](MOBILE_ACCESSIBILITY.md) |
> | Acceptance checklist and 100-point rubric | [`MOBILE_DESIGN_QA.md`](MOBILE_DESIGN_QA.md) |
> | Visual reference analysis (pending image) | [`MOBILE_DESIGN_REFERENCE.md`](MOBILE_DESIGN_REFERENCE.md) |

## 0. How to read status labels

| Label | Meaning |
|---|---|
| `IMPLEMENTED` | Exists in `mobile-frontend/src` today with the value or behaviour stated. Verified by reading the file named. |
| `PROPOSED` | Target defined here; code does not match yet. Implement only as a scoped task, then flip the label with evidence. |
| `PENDING` | Waiting on an input that has not been supplied (reference image, owner decision, device hardware). |

Never describe a `PROPOSED` item as done in reports, PR text or `.ai/` memory.

## 1. Philosophy

**Minimal visual complexity. Maximum functional intelligence.**

- The canvas is white and quiet. Hierarchy comes from type weight, size and spacing, not from colour, borders or shadows.
- One accent (electric blue) marks what is interactive or selected. Status colours appear only when they carry status.
- Graphite (near-black) is reserved for the single most important element on a screen: a hero metric, the active nav pill, or a primary dark surface.
- Numbers are the product. Large, tabular, honest numerals backed by a real API field. If the server does not return a figure, the UI does not show one.
- Density is compact but breathable: more rows visible per screen, never more decoration per row.
- Every pixel serves a job: read state, take an action, or understand a trend. Decoration that does none of these is removed (see `ANTI_AI_SLOP_RULES` in `MOBILE_UI_UX_RULES.md`).

## 2. Where tokens live in code

| Concern | File | Status |
|---|---|---|
| Colour tokens (light + dark) | `mobile-frontend/src/design/tokens.ts` (`graphiteTokens`) | `IMPLEMENTED` (Graphite 2.0 tokens & WCAG AA adjustments, `DEC-338`/`DEC-339`) |
| Theme hook, spacing, radius, sizes, motion, shadow | `mobile-frontend/src/design/theme.ts` | `IMPLEMENTED` (`sizes.touch = 48`, `sizes.control.md = 48`, `radius['2xl'] = 20`, `spacing['2.5xl'] = 40`, `motion.chart = 400`) |
| Type scale + font families | `mobile-frontend/src/design/typography.ts` | `IMPLEMENTED` (scale incl. `titleScreen`, `heroMetric`, `monoMetric`, `monoSm`; `.ttf` bundling stays `PROPOSED`, `FONTS-001`) |
| Reduced motion hook | `mobile-frontend/src/design/useReducedMotion.ts` | `IMPLEMENTED` |

Rules:
1. Components read colours only through `useTheme()`. No raw hex in `src/features/**` or `src/components/**`. The only hex values allowed are in `tokens.ts` and official brand marks in `BrandIcon.tsx`.
2. Keep the existing token **key names** when values change, so the ~170 files that consume them do not churn. New concepts get new keys (listed below as `new`).
3. No hex-alpha string concatenation (`${color}1F`). Every tint is its own token.

## 3. Colour tokens

### 3.1 Light scheme (canonical values)

Ratios are WCAG 2.1 contrast, computed 2026-12-09 (script method: relative luminance, sRGB). AA = 4.5:1 normal text, 3:1 large text (≥ 18.66 px bold / 24 px regular) and non-text UI.

| Role | Canonical value | Code key (existing → target) | Current code value | Status |
|---|---|---|---|---|
| Canvas (screen background) | `#FFFFFF` | `canvas` | `#fafafa` | `PROPOSED` |
| Surface secondary (grouped lists, widgets, inputs at rest) | `#F5F5F7` | `surfaceElevated` → value change; add alias `surfaceSecondary` (new) | `#f5f5f5` | `PROPOSED` |
| Surface tertiary (pressed rows, segmented track, skeleton) | `#EFF0F2` | `surfacePressed` → value change; add alias `surfaceTertiary` (new) | `#efeff3` | `PROPOSED` |
| Surface elevated (sheets, nav bar, menus, white cards on grey) | `#FFFFFF` | `surface` | `#ffffff` | `IMPLEMENTED` |
| Surface inverse (graphite hero widget, active nav pill, toast) | `#202124` | `surfaceInverse` (new) | — | `PROPOSED` |
| Text primary | `#111114` | `textPrimary` | `#111112` | `PROPOSED` (Δ negligible) |
| Text secondary (supporting copy, metadata, captions) | `#666B75` | `textSecondary`; `textMuted` becomes a deprecated alias of it | `#5e5e6c` / `#71717f` | `PROPOSED` |
| Text tertiary (disabled text only, see rule T1) | `#8B9099` | `textDisabled` → value change; alias `textTertiary` (new) | `#b4b4c0` | `PROPOSED` |
| Text placeholder (on white field) | `#6E737D` | `textPlaceholder` (new) | uses `textMuted` | `PROPOSED` |
| Text inverse / on brand | `#FFFFFF` | `textInverse`, `textOnBrand` | `#ffffff` | `IMPLEMENTED` |
| Primary (links, selected, focus, accent marks) | `#234AFF` | `brandPrimary`, `brandFill`, `borderFocus` | `#3b3bff` | `PROPOSED` |
| Primary pressed | `#193AD9` | `brandPrimaryPressed`, `brandFillPressed` | `#2424b8` / `#2a2ad6` | `PROPOSED` |
| Primary hover (web preview / pointer only) | `#193AD9` | `brandPrimaryHover` | `#2d2de0` | `PROPOSED` |
| Primary soft (selected chip, selected row, info surface) | `#E9EEFF` | `brandSubtle`, `semanticInfoSurface` | `#ececff` / `#eff6ff` | `PROPOSED` |
| Primary subtle (very quiet highlight, today cell) | `#F4F6FF` | `brandSubtlest` (new) | — | `PROPOSED` |
| Success (indicator, ring, bar, icon) | `#16865F` | `statusSuccess` (new) | — | `PROPOSED` |
| Success text (on canvas or its surface) | `#12754F` | `semanticSuccess` | `#15803d` | `PROPOSED` |
| Success surface | `#E8F7EE` | `semanticSuccessSurface` | `#f0fdf4` | `PROPOSED` |
| Warning (indicator) | `#A76A00` | `statusWarning` (new) | — | `PROPOSED` |
| Warning text | `#8F5B00` | `semanticWarning` | `#b45309` | `PROPOSED` |
| Warning surface | `#FFF2D0` | `semanticWarningSurface` | `#fffbeb` | `PROPOSED` |
| Danger (indicator, destructive fill) | `#D83B45` | `statusDanger` (new), `dangerFill` | `#b91c1c` | `PROPOSED` |
| Danger text / danger fill pressed | `#C42F3A` | `semanticDanger`, `dangerFillPressed` | `#b91c1c` / `#991b1b` | `PROPOSED` |
| Danger surface | `#FDEBED` | `semanticDangerSurface` | `#fef2f2` | `PROPOSED` |
| Info | `#234AFF` (= primary) | `semanticInfo` | `#2563eb` | `PROPOSED` |
| Border / hairline (dividers) | `#E7E8EB` | `borderDefault`, `hairline` | `#e4e4ea` | `PROPOSED` |
| Border subtle (dividers on secondary surface) | `#EDEEF0` | `borderSubtle` | `#efeff4` | `PROPOSED` |
| Control boundary (unchecked checkbox, radio, switch track, input focus-less outline when needed) | `#8B9099` | `borderStrong` | `#cdcdd7` | `PROPOSED` |
| Overlay (sheet scrim) | `rgba(17,17,20,0.40)` | `overlay` | `rgba(0,0,0,0.4)` | `PROPOSED` |
| Skeleton | `#EFF0F2` | `skeleton` | `#ececf0` | `PROPOSED` |

**Why the status text values differ from the owner hues.** The owner-supplied hues (`#16865F`, `#A76A00`, `#D83B45`) fall below 4.5:1 as text on their own tinted surfaces (4.12, 4.01, 3.95). They stay as the canonical **indicator/fill** colours (all ≥ 3:1 non-text). Text on a status surface uses the darker shade of the same hue (`#12754F` 5.15:1, `#8F5B00` 5.15:1, `#C42F3A` 4.79:1). The visual family is unchanged.

**Brand adaptation.** The previous Graphite v2 accent was indigo `#3b3bff`. The owner direction is electric blue `#234AFF`. They are close in hue; switching changes accent only, no layout. `PROPOSED` as one atomic token change (no per-screen edits).

#### Light contrast evidence

| Pair | Ratio | Result |
|---|---|---|
| textPrimary `#111114` on canvas / secondary | 18.85 / 17.31 | AA, AAA |
| textSecondary `#666B75` on canvas / secondary / tertiary | 5.35 / 4.91 / 4.69 | AA |
| textSecondary on primary soft `#E9EEFF` | 4.62 | AA |
| textTertiary `#8B9099` on canvas / secondary | 3.21 / 2.95 | **Fails AA text** → rule T1 |
| textPlaceholder `#6E737D` on white field | 4.76 | AA |
| primary `#234AFF` on canvas / secondary / primary soft | 6.01 / 5.52 / 5.19 | AA |
| white on primary / primary pressed | 6.01 / 7.93 | AA |
| success text `#12754F` on canvas / success surface | 5.70 / 5.15 | AA |
| warning text `#8F5B00` on canvas / warning surface | 5.73 / 5.15 | AA |
| danger text `#C42F3A` on canvas / danger surface | 5.50 / 4.79 | AA |
| white on danger fill `#D83B45` | 4.53 | AA (minimum; keep label ≥ 14 px semibold) |
| success / warning / danger indicators on canvas (non-text) | 4.56 / 4.46 / 4.53 | ≥ 3:1 |
| control boundary `#8B9099` on canvas (non-text) | 3.21 | ≥ 3:1 |
| white on inverse `#202124` | 16.10 | AA, AAA |
| `#C9CCD2` (secondary text inside graphite widget) on `#202124` | 10.01 | AA |
| primary `#234AFF` on graphite `#202124` | 2.68 | **Fails** → use dark-scheme primary `#7B93FF` (5.72) inside graphite widgets |
| hairline `#E7E8EB` on canvas | 1.23 | decorative divider only; never the sole boundary of a control |

Rules:
- **T1** `textTertiary` is for disabled text only (WCAG exempts inactive controls). Never use it for metadata, timestamps, captions, chart labels or placeholders.
- **T2** Inside a graphite (`surfaceInverse`) widget, text is `#FFFFFF` (primary) or `#C9CCD2` (secondary) and the accent is `#7B93FF`. Status indicators inside graphite use the dark-scheme status values.
- **T3** Status never rides on colour alone: pair it with a label, icon or shape (see `MOBILE_ACCESSIBILITY.md`).

### 3.2 Dark scheme (derived)

Dark mode exists today (`useTheme()` follows `useColorScheme()`), so every light token has a dark counterpart. Values below are derived from the light set (same hue family, luminance inverted) and validated.

| Role | Dark value | Key | Evidence |
|---|---|---|---|
| Canvas | `#111214` | `canvas` | — |
| Surface secondary | `#1A1B1F` | `surfaceElevated` / `surfaceSecondary` | textSecondary 7.21:1 |
| Surface tertiary | `#24262B` | `surfacePressed` / `surfaceTertiary` | textSecondary 6.34:1 |
| Surface elevated (sheets) | `#1A1B1F` | `surface` | — |
| Surface inverse (active nav pill, graphite widget becomes light) | `#F2F3F5` | `surfaceInverse` | `#111114` on it 16.98:1 |
| Text primary / secondary / tertiary | `#F2F3F5` / `#A3A8B2` / `#8A8F99` | as light | 16.88 / 7.86 / 5.77 on canvas |
| Primary (text, focus, marks) | `#7B93FF` | `brandPrimary`, `borderFocus` | 6.66 on canvas, 6.11 on secondary |
| Primary fill (behind white labels) | `#3355FF` | `brandFill` | white 5.41:1 |
| Primary fill pressed | `#2A47E0` | `brandFillPressed` | — |
| Primary soft | `#1C2550` | `brandSubtle` | `#7B93FF` 5.22, textPrimary 13.23 |
| Primary subtle | `#161B33` | `brandSubtlest` | — |
| Success / surface | `#3FC98C` / `#0E2A1E` | `semanticSuccess` / `semanticSuccessSurface` | 8.88 canvas, 7.27 surface |
| Warning / surface | `#F0B23C` / `#2B2108` | `semanticWarning` / `semanticWarningSurface` | 9.94 canvas, 8.41 surface |
| Danger / surface | `#FF6B73` / `#2D1316` | `semanticDanger` / `semanticDangerSurface` | 6.79 canvas, 6.25 surface |
| Danger fill | `#D83B45` | `dangerFill` | white 4.53 |
| Border / hairline | `#2A2C31` | `borderDefault`, `hairline` | decorative |
| Control boundary | `#8A8F99` | `borderStrong` | 5.77 non-text |
| Overlay | `rgba(0,0,0,0.60)` | `overlay` | — |

In dark mode the "graphite hero" inverts to a light `surfaceInverse` card with dark text: emphasis by contrast, not by a fixed colour.

### 3.3 Data-visualisation palette

| Use | Token | Notes |
|---|---|---|
| Primary series / current period | `brandPrimary` | One series per chart gets the accent. |
| Comparison / previous period / remainder | `textSecondary` at full opacity for lines, `surfaceTertiary` for track fills | No second hue for comparison. |
| Emphasis bar (today, selected) | `textPrimary` (graphite) | Used sparingly, one mark. |
| Status-coded segments (on time / late / absent, overdue) | `statusSuccess`, `statusWarning`, `statusDanger` | Only when the data *is* status. Each segment also labelled. |
| Gridlines | `borderDefault` | Max 3 horizontal gridlines; no vertical gridlines. |
| Axis / value labels | `textSecondary` | Never `textTertiary`. |

Maximum three hues in one chart. Never assign random colours to categories; categorical series beyond three collapse to "Other".

## 4. Typography

### 4.1 Font family

- **Canonical family:** IBM Plex Sans (interface) + JetBrains Mono (identifiers only) — `IMPLEMENTED` in `typography.ts`.
- **Known gap:** the font files are **not bundled** (`assets/fonts/` holds only `FONTS.md`), so devices and the web preview render the platform fallback. Bundling the OFL font files is `PROPOSED` (asset files + `react-native.config.js` link; no npm package). Until then, specs assume the system sans and must survive it.
- No other family may be introduced. Alternatives (for example Inter) are `PROPOSED` only and need owner approval.

### 4.2 Scale (role → existing variant)

| Role | Target size / weight | Existing `Text` variant | Status |
|---|---|---|---|
| Display metric (hero numbers) | 36–44 / 700, line 1.1, letterSpacing −0.5, tabular | `displayLg` 36/44 bold | `IMPLEMENTED` (tabular `PROPOSED`) |
| Hero title / large metric | 28–34 / 700 | `displaySm` 28/36 bold | `IMPLEMENTED` |
| Screen title | 24–28 / 700 | none (`headingLg` is 22/30 semibold) | `PROPOSED`: add `titleScreen` 24/32 bold |
| Section title | 17–20 / 600 | `headingMd` 18/26 semibold | `IMPLEMENTED` |
| Card / row title | 15–17 / 600 | `headingSm` 15/22 semibold | `IMPLEMENTED` |
| Body | 14–16 / 400 | `bodyMd` 14/20, `bodyLg` 16/24 | `IMPLEMENTED` |
| Supporting text | 12–14 / 400 | `bodySm` 13/18 | `IMPLEMENTED` |
| Metadata (timestamps, counts, chips) | 11–12 / 500 | `labelSm` 12/16 medium; `caption` 11/16 regular | `IMPLEMENTED` |
| Button / control label | 14–16 / 500–600 | `labelMd` 14/20, `labelLg` 16/22 | `IMPLEMENTED` |
| Identifiers (IDs, codes) | 13 mono | `codeRegular`, `codeMedium` | `IMPLEMENTED` |

Rules:
- **Tabular numerals** for every changing number (metrics, timers, counts, money, percentages): `fontVariant: ['tabular-nums']` on the sans family. Today `numericTabular` switches to JetBrains Mono; mono is for identifiers, not metrics. Adding `fontVariant` to `display*`/`heading*` metric usage is `PROPOSED`.
- **Dynamic type:** `Text` sets `allowFontScaling` (`IMPLEMENTED`). Layouts must hold at 200% font scale: rows wrap, never truncate the primary label to one character, hero metrics may cap with `maxFontSizeMultiplier={1.4}` (display only).
- No uppercase + letter-spaced section labels. Sentence case everywhere.
- Max two weights per component (for example 600 title + 400 body).
- Raw `fontSize` in feature code is forbidden except the documented chrome/PIN cases already listed in the Graphite v2 report.

## 5. Spacing

4-pt grid. Allowed steps: **4, 8, 12, 16, 20, 24, 32, 40, 48**.

| Key in `theme.ts` | Value | Status |
|---|---|---|
| `xs` | 4 | `IMPLEMENTED` |
| `sm` | 8 | `IMPLEMENTED` |
| `md` | 12 | `IMPLEMENTED` |
| `base` | 16 | `IMPLEMENTED` |
| `lg` | 20 | `IMPLEMENTED` |
| `xl` | 24 | `IMPLEMENTED` |
| `2xl` | 32 | `IMPLEMENTED` |
| `2.5xl` | 40 | `IMPLEMENTED` |
| `3xl` | 48 | `IMPLEMENTED` |

Layout rules:
- Screen horizontal padding: **16** on phones < 400 pt wide, **20** on ≥ 400 pt; content max width `sizes.maxContent` (720) centred on tablets and the web preview.
- Between sections: 24 (compact screens) or 32 (dashboard). Inside a widget: 16. Between rows inside a group: 0 with a hairline, or 8 for card rows.
- Every screen respects safe areas via `react-native-safe-area-context` (`IMPLEMENTED` in the tab bar; required on every full-screen view and sheet).
- Target phones: 320 pt (iPhone SE 1st gen / small Android) to 430 pt (Pro Max), plus tablets via max width. Nothing may overflow horizontally at 320 pt.

## 6. Radius

| Role | Value | Key | Status |
|---|---|---|---|
| Inline marks (bar ends, progress track, tag) | 4 | `radius.sm` | `IMPLEMENTED` (restricted use) |
| Controls (buttons, inputs, chips, segmented thumb) | 8 | `radius.md` | `IMPLEMENTED` |
| Rows groups, list panels, standard widgets | 12 | `radius.lg` | `IMPLEMENTED` |
| Hero widgets, large cards | 16 | `radius.xl` | `IMPLEMENTED` |
| Bottom sheets (top corners), modal cards | 20 | `radius['2xl']` | `IMPLEMENTED` |
| Pills (nav active pill, filter chips, avatar, segmented track ends) | 9999 | `radius.full` | `IMPLEMENTED` |

Never mix two radii on one nesting level. A child inside a rounded container uses a radius ≤ parent radius − parent padding (or 0).

## 7. Elevation

- Flat by default. Grouping is done with `surfaceSecondary` fills on the white canvas, not borders or shadows.
- **One shadow**: `floatingShadow()` in `theme.ts` (`IMPLEMENTED`) for floating elements only: FAB, toast, dragged item. Sheets use the scrim, not a shadow.
- Hairline borders (`hairlineWidth`, `borderDefault`) only between rows and around white elevated elements that sit on white (menus).
- No card inside a card. A widget is one surface; its internal groups use spacing and hairlines.

## 8. Sizes

`sizes` in `theme.ts` (`IMPLEMENTED`): `touch: 48`, controls `36/48/52`, `icon: 16/20/24`, avatar `20–56`, FAB `56`, tab bar `60`, `maxContent: 720`.
Targets per accessibility doc: tap target ≥ **48 dp on Android, 44 pt on iOS**. Shared interactive targets enforce `sizes.touch` (`48pt`) directly or via `hitSlop`. (`IMPLEMENTED` in `theme.ts`, `Button`, `Chip`, `Segmented`, `CompletionCircle`, `DateField`, `TimeField`, `IconButton`).

## 9. Motion tokens

| Purpose | Range | Token today | Status |
|---|---|---|---|
| Press feedback | 80–120 ms | `motion.fast` 120 | `IMPLEMENTED` (upper bound) |
| Component change (chip select, segmented thumb, expand) | 150–220 ms | `motion.base` 200 | `IMPLEMENTED` |
| Sheet in/out | 220–300 ms | `motion.slow` 280 | `IMPLEMENTED` |
| Screen transition | 220–320 ms | native stack default | `IMPLEMENTED` (platform) |
| Chart/gauge draw-in | 300–500 ms | `motion.chart` 400 | `IMPLEMENTED` |
| Skeleton pulse | 900 ms one way | `motion.pulse` | `IMPLEMENTED` |

Easing: standard ease-out for enter, ease-in for exit. No spring overshoot on data. When `useReducedMotion()` is true the animation is **skipped**, not shortened (`IMPLEMENTED` rule in `theme.ts`).

## 10. Graphite 2.0 code migration status (`DEC-338`, `DEC-339`)

1. Token values in `tokens.ts` (`surfaceSecondary`, `surfaceTertiary`, `surfaceElevated`, `surfaceInverse`, `textSecondary: #666B75` light / `#A1A1AA` dark, `semanticDanger: #C42F3A` light, `chartTrack`, `chartGrid`, `chartNeutral`, `focusRing`, `selectionSurface`): `IMPLEMENTED`.
2. `Panel.tsx` and widget/form containers flattened onto `surfaceSecondary`/`surfaceElevated` without border clutter: `IMPLEMENTED`.
3. `titleScreen` / `heroMetric` / `monoMetric` / `monoSm` tabular numerals, `radius['2xl']` (20), `spacing['2.5xl']` (40), `motion.chart` (400), `sizes.touch` (48), `sizes.control.md` (48): `IMPLEMENTED`.
4. Bundle IBM Plex Sans / JetBrains Mono `.ttf` font files under `assets/fonts/`: `PROPOSED` (`FONTS-001` — system/web fallback active).
5. Bottom tab dark pill (`TenantNavigator`), Top-bar module switcher (`TenantRootTopBar`), shared `Notice.tsx` / `CompletionCircle.tsx`, and retirement of `components/forms.tsx` / `components/workflow.tsx` / `workspace/ui.tsx` callers: `IMPLEMENTED`.

Dependencies: none new. All of the above use packages already in `mobile-frontend/package.json`.

## 11. Mandatory rule and agent procedure

**Rule:** Before creating, editing, refactoring or redesigning any mobile UI, read and follow the canonical Intellix.Bot mobile design system, UX rules, component standards and relevant screen specifications.

1. **Inspect existing components** in `mobile-frontend/src/design/components/`, `src/components/` and the feature folder; find each needed contract in `MOBILE_COMPONENT_STANDARDS.md`.
2. **Read the tokens** (this file, `src/design/tokens.ts`, `theme.ts`, `typography.ts`). Use `useTheme()`; no raw hex or off-scale values.
3. **Follow the screen spec** in `MOBILE_SCREEN_SPECIFICATIONS.md` (or write one from its template before building a new screen).
4. **Reuse components**; create a new shared one only when the inventory marks it `PROPOSED`, in the folder it names, and update the inventory.
5. **Use vector icons** through `Icon` / `Glyph` / `BrandIcon` (Lucide + `react-native-svg`); no emoji or text glyphs.
6. **Implement all states** (loading, refresh, empty, filtered-empty, partial, offline, error, permission-denied, mutation success/failure).
7. **Preserve logic and permissions**: same API calls, offline behaviour and capability checks (`src/access/capabilities.ts`); no client-side role logic; no second permission system.
8. **Check responsiveness**: 320–430 pt phones, tablets via `maxContent`, safe areas, keyboard, 200% font scale.
9. **Check accessibility** per `MOBILE_ACCESSIBILITY.md`.
10. **Run the checklist and rubric** in `MOBILE_DESIGN_QA.md` with evidence; unchecked items are `NOT CHECKED`, never passed.

`docs/design/DESIGN_SYSTEM.md`, `DESIGN_TOKENS.md` and `WEB_UX_GUIDELINES.md` govern the web app; `docs/design/MOBILE_UX_GUIDELINES.md` is superseded by this set.
