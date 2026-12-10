# Intellix.Bot Mobile Icon & SVG Guidelines (canonical)

> `CANONICAL` (`DEC-326`). Icons, brand marks, charts and gauges.

## 1. Libraries (already installed, owner-approved `DEC-325`)

| Package | Version | Use |
|---|---|---|
| `lucide-react-native` | 0.475.0 | The only UI icon set. |
| `react-native-svg` | 15.11.2 | Charts, gauges, rings, `ScreenState` art, brand SVGs. |

No other icon font or icon package may be added. Any new vector need is met by Lucide or by a hand-written `react-native-svg` component in `src/design/components/` or `src/components/charts/`.

## 2. Wrappers (use these, never import Lucide directly in features)

| Wrapper | File | Purpose | Today |
|---|---|---|---|
| `Icon` | `design/components/Icon.tsx` | All in-content icons (57 mapped names, `IconName`) | default size 18, stroke 1.75 |
| `Glyph` | `design/components/Glyph.tsx` | Bottom-tab icons (8 names) | default size 22, stroke 2 |
| `AccountIcon` | `features/account/icons.tsx` | Account screen icons (14 mappings) | — |
| `BrandIcon` | `design/components/BrandIcon.tsx` | Official third-party marks (Google, WhatsApp, Microsoft, Slack) for sign-in methods | official colours |

Adding an icon = add the Lucide component to the wrapper's map with a semantic name (`'overdue'`, not `'AlertCircle'`).

## 3. Size scale

| Size | Use |
|---|---|
| 12–14 | Inline with `labelSm`/`caption` metadata (due-date clock, chevron in chips) |
| 16 | Inline with body text, list-row trailing chevrons, input adornments |
| 20 | Default UI icon: list-row leading icons, `IconButton`, header actions |
| 22–24 | Bottom-tab glyphs (22), sheet headers and empty-state leading icons (24) |
| 24 | Large touch icons (FAB uses 24) |

- Off-scale sizes found in code (15, 18, 19, 28 — `Icon` default 18) are tech debt (`UIX-017`); new code uses the scale only. Changing the `Icon` default to 20 is `PROPOSED` (visual check required).
- Empty/error illustrations are `ScreenState` SVG rings, not enlarged icons (no 80 pt icons as art).
- Icon tap targets: always ≥ 48 regardless of glyph size.

## 4. Stroke

- **One stroke weight: 1.75** for all Lucide icons at 16–24.
- 12–14 sizes may use 2 for legibility.
- `Glyph` uses 2 at 22 today: `PROPOSED` to move to 1.75 together with the dark-pill tab change, so tab and content icons match.
- Never mix filled and outline icons in one group. Selected state is shown by the container (pill, tint), not by swapping to a filled glyph.

## 5. Colour

- Default `textSecondary` for informational icons, `textPrimary` for actionable icons in headers, `brandPrimary` for selected/interactive accents, status colours only for status icons (paired with text).
- Inside graphite surfaces: `#FFFFFF` / `#C9CCD2`, accent `#7B93FF`.
- Icons are decorative (`accessibilityElementsHidden`) when next to a text label; icon-only controls carry `accessibilityLabel` on the button.

## 6. Prohibited

- Emoji as icons or status (✅ ⚠️ 🔥 ✨). Text glyphs as icons (`›`, `▾`, `✕`, `←`).
- New logos or brand marks for Intellix.Bot or third parties. `AuthBrandHeader` keeps the existing brand mark; third-party marks only via `BrandIcon` with official artwork.
- Raster icons (PNG) for UI.
- Decorative icon clusters, icon-in-coloured-circle tiles with random colours (S9).

## 7. Charts and gauges (SVG drawing rules)

All charts are real SVG via `react-native-svg`, geometry in `components/charts/chartMath.ts`.

| Element | Rule |
|---|---|
| Line | stroke 2, round joins/caps, `brandPrimary`; comparison line `textSecondary` 1.5, dashed 4/4 |
| Area fill | optional, series colour 8–12% → 0% vertical fade (only permitted gradient, S1) |
| Bars | width ≥ 8, gap ≥ 4, top radius 4, bottom square; today/selected bar `textPrimary` |
| Ring | stroke 6/8/10 by size, round cap, track `surfaceTertiary`, start 12 o'clock, clockwise |
| Semi-gauge | 180° arc from 9 to 3 o'clock, stroke 10, track `surfaceTertiary`, optional target tick 2 × 8 `textPrimary` |
| Sparkline | stroke 1.5–2, no axes, height 24–40, optional end dot r = 3 |
| Gridlines | ≤ 3 horizontal, hairline `borderDefault`; no vertical gridlines |
| Labels | `labelSm` `textSecondary`, tabular; value labels on bars only when ≤ 7 bars |
| Animation | draw-in once, `motion.chart` (`PROPOSED` 400 ms), skipped under reduced motion |
| Empty | "Not enough data yet" text; never a flat-zero line pretending to be data |

Every chart component accepts `accessibilityLabel` and renders a text summary (see `MOBILE_ACCESSIBILITY.md` §5).
