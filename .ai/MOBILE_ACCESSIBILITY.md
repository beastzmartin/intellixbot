# Intellix.Bot Mobile Accessibility Standard (canonical)

> `CANONICAL` (`DEC-326`). Target: WCAG 2.2 AA applied to native mobile, plus platform guidelines (Apple HIG, Material). Accessibility failures block release regardless of rubric score.

## 1. Contrast

- Text ≥ 4.5:1 (≥ 3:1 for ≥ 18.66 px bold / 24 px regular). Non-text UI (icons that carry meaning, control boundaries, focus indicators, chart marks) ≥ 3:1.
- Validated pairs and the restricted tokens (`textTertiary` disabled-only, accent inside graphite) are in `MOBILE_DESIGN_SYSTEM.md` §3. Any new colour pair needs a computed ratio in that table before use.
- Both light and dark schemes are checked.

## 2. Touch targets

- ≥ **48 × 48 dp** (Android) / **44 × 44 pt** (iOS); one code path → use 48. Smaller visuals get `hitSlop`.
- ≥ 8 between adjacent targets. Destructive actions not adjacent to the primary action.

## 3. Screen readers (VoiceOver / TalkBack)

- Every interactive element: `accessibilityRole` + `accessibilityLabel` (+ `accessibilityHint` when the result is not obvious) + `accessibilityState` (`selected`, `checked`, `disabled`, `busy`, `expanded`).
- Rows are one focusable element with a composed label ("Design review, due tomorrow, high priority"); secondary actions in the row are separate elements or exposed via `accessibilityActions` (swipe actions must be reachable this way).
- Headings: screen title and section titles use `accessibilityRole="header"`.
- Decorative icons hidden (`accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"`) — `Glyph` already does this.
- Live updates (timer, toast, sync state) use `accessibilityLiveRegion="polite"` / `AccessibilityInfo.announceForAccessibility` sparingly; the running timer announces on demand, not every second.
- Sheets: focus moves into the sheet, is trapped while open, returns to the trigger on close; `accessibilityViewIsModal` on iOS.
- Badges: included in the parent label ("Approvals, 3 awaiting your decision") — already done for the Approvals tab.

## 4. Colour is never the only signal

- Status = colour + text (`StatusTag`) or colour + icon + label.
- Overdue = danger text + clock/alert icon + the word or date.
- Chart series distinguished by position/label, not only hue; selected chips show a check icon.
- Calendar day states use icon or label inside the cell in addition to colour.

## 5. Charts and data

- Every chart has a text alternative: one summary sentence (`accessibilityLabel`) plus, for multi-value charts, an accessible list of values (expandable "Show data" row or `accessibilityActions` to step through points).
- Rings/gauges: `accessibilityRole="progressbar"` with `accessibilityValue`.
- Numbers read with units ("6 hours 20 minutes", not "6h20m"): provide a spoken label separate from the visual string.

## 6. Dynamic type and layout

- `allowFontScaling` stays on (`Text` sets it). Test at 100%, 135%, 200%.
- At large sizes rows wrap to multiple lines, metric grids collapse from 2 columns to 1, horizontal chip rows stay scrollable, buttons grow in height.
- Only display metrics may cap scaling (`maxFontSizeMultiplier` 1.4). Never cap body text.
- Landscape and split-screen must not clip content (use `maxContent` and scroll).

## 7. Motion and haptics

- `useReducedMotion()` true → skip non-essential animation (sheets appear without slide, charts render final state, no count-up).
- No flashing > 3 times per second.
- Haptics are supplementary; every haptic event also has a visual change.

## 8. Forms and input

- Visible label for every field (placeholder is not a label). Errors announced and linked (label + error text in the field's accessibility label).
- Correct keyboard types and `textContentType`/`autoComplete` (one-time-code for OTP, email, tel, password).
- Keyboard never hides the focused field or the submit button.

## 9. Language

- Hindi/English via `src/i18n` (`DEC-303`). Screen readers get the same language as the UI; numbers and dates formatted per locale.

## 10. Verification (what counts as evidence)

| Check | Tooling | Status |
|---|---|---|
| Contrast math | computed ratios in the design-system table | available |
| Labels/roles present | Jest + `@testing-library/react-native` queries by role/label (`tests/unit/design/`) | available |
| Web preview a11y tree | built-in browser `read_page` against `npm run web:preview:live` | available (approximation only) |
| VoiceOver / TalkBack, Dynamic Type, real touch targets | physical device or simulator with native build | `PENDING` — `ios/` and `android/` are `NATIVE_CONFIG.md` specs (`UIX-007`, `REL-BLK-001`) |

A screen may not be reported as "accessible" on web-preview evidence alone; say "web-preview checked, device pending".
