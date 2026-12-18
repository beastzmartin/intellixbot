# INTELLIX.BOT — GRAPHITE 3.0
## Premium Mobile UI Refinement Master Prompt

**Target:** Existing Intellix.Bot React Native mobile application (Android and iOS)  
**Purpose:** Visual refinement and interaction polish only  
**Design direction:** Quiet luxury · Precision engineering · Professional operational intelligence

---

## 1. Your role and mission

Act as a Principal Mobile Product Designer, Senior React Native UI Engineer, Design Systems Architect, Accessibility Specialist, and Mobile Performance Engineer.

Upgrade the **existing** Intellix.Bot mobile application to an exceptionally beautiful, premium, professionally designed, highly consistent enterprise mobile experience. The application should communicate the power of a complete business operating system without looking complicated, generic, or AI-generated.

Improve the actual existing UI, not just write recommendations. Inspect the repository and follow all applicable AGENTS.md instructions first. Identify the current design tokens, components, screens, navigation, icon library, chart library, theme implementation, dependencies, and established architecture before making changes.

Work only on the existing mobile application. Preserve all functionality, behavior, user journeys, data, security protections, and business contracts.

## 2. Absolute scope boundaries — UI improvements only

**DO NOT CREATE NEW FEATURES. DO NOT CREATE NEW SCREENS OR MODULES. DO NOT REBUILD THE APPLICATION.**

- Do not add new business functionality, modules, navigation destinations, settings, fields, dashboard widgets, workflows, permissions, or user journeys.
- Do not add new statistics, calculated business metrics, fabricated numbers, demo content, or placeholder cards to production screens.
- Do not redesign the information architecture or replace existing navigation.
- Do not change routes, backend logic, APIs, DTOs, database schemas, authentication, OTP providers, workspace entitlements, role-based access control, multi-tenant isolation, approval contracts, financial contracts, AI billing, or existing Phoenix protections.
- Do not alter existing form validation, task lifecycle rules, attendance rules, scan behavior, location permissions, inventory calculations, procurement logic, or sync semantics.
- Do not introduce dependencies, replace libraries, migrate frameworks, or build an alternative app without explicit approval.
- Do not remove working functionality just because it is difficult to style.
- Do not replace native accessible components with inaccessible handcrafted interactions.
- Do not add decorative text, invented labels, badges, unnecessary headings, or UI elements that provide no actual value.
- Prefer modifying existing components, styles, themes, and presentation-only wrappers. Small local visual assets, such as decorative SVG artwork, are permitted solely when necessary to refine existing cards and compatible with the existing stack.
- Reuse existing components and correct visual inconsistencies at the source rather than creating duplicate component families.

If an item in this document does not already exist in the project, skip it. These instructions describe **how to improve existing elements**, not a mandate to create missing ones.

---

## 3. Design philosophy

The visual language must feel like a flagship business application:

- **Quiet luxury:** deliberate proportions, sophisticated neutrals, restrained accents, elegant surfaces.
- **Editorial clarity:** excellent information hierarchy, alignment, purposeful typography, and meaningful white space.
- **Native craftsmanship:** responsive gestures, smooth transitions, beautiful feedback, and platform-appropriate controls.
- **Operational intelligence:** emphasize the information users need to make decisions; don't overwhelm them with decorations.
- **Consistency:** every existing screen must look like it belongs to the same Intellix.Bot ecosystem.
- **Precision:** no random margins, inconsistent radii, misaligned icons, awkward heights, overflowing labels, or unfinished states.

Enterprise functionality must remain intact beneath a consumer-grade mobile experience.

## 4. Refine the existing visual tokens

Use the current project design system as the authority; reconcile and improve it rather than arbitrarily replacing every existing token. The following palette is a proposed visual direction, to adopt only where compatible with the established Intellix.Bot brand.

| Role | Light-mode direction | Dark-mode direction |
|---|---|---|
| Brand identity | Midnight Indigo #191A3D | Refined Indigo #A5B4FC |
| Primary action | #4263EB | Accessible blue/indigo variant |
| App background | #F7F8FA | #101114 |
| Content surface | #FFFFFF | #1C1E24 |
| Secondary surface | #EFF1F5 | #242731 |
| Primary text | #191A24 | #F4F5F7 |
| Secondary text | #5B6270 | #B2B7C2 |
| Dividers | #E5E7EB | #353944 |
| Success | Emerald semantic token | Accessible lighter emerald |
| Warning | Amber semantic token | Accessible lighter amber |
| Error | Crimson semantic token | Accessible lighter crimson |

Use semantic theme tokens; ensure text and controls have sufficient contrast. Never use color alone to communicate important status.

### Geometry and rhythm

- Consistent spacing scale: 4, 8, 12, 16, 20, 24, 32, 40 dp, adapted to the existing system.
- Screen insets: generally 16–20 dp.
- Card inner padding: typically 16–20 dp, larger only for meaningful hero cards.
- Standard card corner radius: 12–16 dp; prominent surfaces: 18–24 dp.
- Control touch area: target at least 48 × 48 dp.
- Primary button height: typically 48–56 dp.
- Avoid unnecessary pill shapes and excessive corner rounding.
- Prefer subtle borders, restrained elevation, and deliberate layering over heavy shadows.
- Align adjacent card edges, icon centers, baselines, and numerical values consistently.

### Typography

- Preserve existing supported fonts; do not introduce extra font families or network-loaded fonts.
- Refine screen titles around 24–28 sp, hero numbers around 28–40 sp, section titles around 17–20 sp, body around 14–16 sp, metadata around 12–13 sp, adjusted for actual content and existing typography.
- Use tabular numerals for quantities, attendance durations, monetary amounts, and business statistics if supported.
- Limit font-weight variations; maintain clear hierarchy.
- Ensure important labels and values remain legible at larger system text sizes.

---

## 5. Extraordinary premium card design

Redesign the cards that already exist throughout the application, including dashboard, task, attendance, HRMS, project, approval, calendar, asset, record, inventory, procurement, analytics, AI, or communication cards wherever those surfaces are currently implemented.

Every card should have one clear purpose, a hierarchy, an appropriate surface treatment, and generous but efficient padding.

### A. Signature hero cards

For existing primary summary cards only:

- Use a rich midnight-indigo or graphite background where appropriate.
- Create layered, subtle depth with a restrained tonal gradient or decorative SVG background.
- Place the main metric, primary status, or purpose in a clearly dominant position.
- Use a supporting label and existing contextual metadata; avoid filler content.
- Reserve the opposite side for an existing circular statistic, relevant icon, or subtle decorative artwork.
- Keep data unobstructed and ensure all content is readable.
- Maintain a beautiful responsive layout on narrow screens.
- Never turn every card into a dark hero card.

Illustrative composition (adapt only to existing content):

```text
╭────────────────────────────────────╮
│ Today's attendance                 │
│                                    │
│  04h 32m              ╭──────╮     │
│  On duty              │  ◯   │     │
│  Clocked in at 09:02  ╰──────╯     │
│                  subtle tonal art  │
╰────────────────────────────────────╯
```

The decorative region must support the content without competing with it. Never derive a progress value when no authoritative progress denominator exists.

### B. Compact statistics cards

- Make the existing statistic value dominant and its label easy to scan.
- Use a clear, context-appropriate icon, not arbitrary colored icon backgrounds everywhere.
- Keep visual hierarchy consistent across cards.
- Align comparable numbers and labels in grids.
- Display existing comparison values, dates, or trends only where those values are already available.
- Do not invent trend percentages or add new metric cards.
- Handle long numbers through layout and supported number formatting without losing required precision.
- On small phones, adapt to one or two columns rather than clipping content.

### C. Operational entity cards

For existing task, approval, asset, record, inventory, or project cards:

- Keep title, actual status, and important values prominent.
- Group related existing metadata into a clean secondary line.
- Show avatars, dates, priorities, quantities, or progress only if currently part of that experience.
- Avoid excessive nested cards, multiple border boxes, and overcrowded badges.
- Maintain distinction between selection, pressed, disabled, completed, and normal states.
- Use professional, restrained colored accents for genuine operational meaning.
- Keep existing actions accessible and avoid conflicting press targets inside a whole-card pressable.

### D. Action and alert cards

- Give existing urgent alerts and important decisions the right amount of prominence.
- Use light semantic surfaces, strong labels, and clear existing actions.
- Keep success, warning, and destructive states visually distinguishable with text/icons as well as color.
- Do not make every alert red or every card interactive.

### E. List and grouping surfaces

Not every list item needs a card. Use clean grouped surfaces, subtle separators, and aligned rows for dense operational screens. Avoid visual fragmentation caused by individual heavy cards around every small item.

---

## 6. Stunning professional circular statistics and charts

Refine existing data visualizations into premium, beautifully rendered circular statistics, progress rings, radial indicators, donut charts, and compact trend visualizations where the existing data and chart capability justify them.

**Do not create new dashboard widgets or change statistic definitions.** A circular visual may replace the presentation of an existing completion/progress statistic, but it must represent the same authoritative data.

### Progress ring specification

- Rounded stroke caps and an unobtrusive neutral track.
- Precise arc rendering and consistent visual thickness.
- Center the actual percentage or existing metric in a strong numerical style.
- Place its accessible human-readable label close to the value.
- Use one semantic accent; only use multiple segments for actual categories.
- Make the ring approximately 64–112 dp depending on the existing card size and available space.
- Use subtle entry/update animation only when supported, without resetting it on unrelated re-renders.
- Support 0% and 100% correctly; distinguish unavailable data from zero.
- Never show an invented ring fill for an absolute value without a meaningful denominator.
- Handle missing, invalid, negative, and over-target values truthfully; do not cosmetically hide data problems.
- Expose accessible text equivalent to the ring.
- Do not introduce a chart dependency solely for appearance. Use existing chart, SVG, or native capabilities.

### Donut and distribution charts

- Use meaningful segments backed by existing authoritative work data.
- Prefer clean segment spacing and balanced restrained colors.
- Show exact existing quantities in a nearby accessible legend or detail.
- Avoid decorative 3D, pseudo-3D pies, unnecessary shadows, and unreadable labels.
- Never use a chart if a simple number gives the information more clearly.

### Existing charts and sparklines

- Refine axis labels, legend spacing, line weights, gridline opacity, markers, and tooltips.
- Use trends only when actual time-series data exists.
- Retain existing units, scales, date ranges, financial precision, filters, and interaction behavior.
- Preserve the meaning and accessibility of the existing charts.
- Ensure all charts work in light and dark themes and do not clip.

Possible visual refinements where the corresponding metric already exists:

| Existing value type | Recommended presentation |
|---|---|
| Task completion fraction | Centered progress ring |
| Attendance against known shift duration | Radial progress with exact elapsed time |
| Project milestone progress | Refined linear or circular progress |
| Status category distribution | Donut chart with meaningful legend |
| Actual stock utilization ratio | Compact progress indicator |
| Time-series productivity or activity | Subtle sparkline or existing line chart |
| Absolute monetary or stock value | Clear tabular number; no invented percentage |

---

## 7. Premium card backgrounds: tasteful images and SVG artwork

Introduce refined professional visual depth into suitable **existing** hero cards, without cluttering the app.

Prefer original decorative SVG patterns or existing appropriately licensed brand assets:

- Subtle contour lines, curved arcs, concentric circles, fine grids, orbital paths.
- Tonal abstract geometric shapes, soft gradients, sophisticated abstract waves.
- Minimal professional illustrations relevant to the card's actual purpose.
- Occasional restrained background image treatments if an appropriate existing or authorized image is available.
- Dark-on-dark or light-on-light artwork with low visual intensity.

### Mandatory background rules

- Artwork should normally sit behind content, toward an edge or corner away from important text.
- Keep decorative elements around 5–15% opacity as an initial visual direction; tune after contrast testing.
- Use a quiet overlay or solid text region for a photograph.
- Preserve the original Intellix.Bot branding and logo.
- No copying proprietary artwork, remote hotlinked images, unapproved external asset requests, or competitor screenshots.
- No fake statistics embedded in SVG artwork.
- Do not embed essential text or numerical values inside decorative images.
- Decorative artwork must be ignored by assistive technology.
- Optimize SVG path complexity and image size; use existing rendering support.
- Background assets must not cause layout shifts, slow list rendering, or introduce a dependency.
- Clip background artwork correctly to the existing surface radius without clipping text or controls.
- Provide light/dark variants or neutral artwork that remains attractive in both.

Apply this treatment selectively to prominent summary cards. Most cards should remain crisp, clean, and professional.

---

## 8. Beautiful checkboxes, completion ticks, toggles and selection controls

Polish all **existing** inputs and selection states while preserving their event semantics, validation, and accessibility.

### Premium checkbox and completion tick

- A precise 20–24 dp visible control with a larger accessible touch area.
- Crisp border, subtle corner radius, and well-centered checkmark.
- Elegant selected background using the proper semantic or brand token.
- A smooth, brief checkmark transition; no exaggerated bouncing.
- Support unchecked, checked, existing indeterminate, disabled, error, focus, and pressed states.
- Keep the associated label aligned with the control, even when multi-line.
- For task completion indicators, preserve the actual lifecycle and approval behavior. A completion tick must not imply success until the operation is confirmed as appropriate.

### Premium toggle/switch

- Refine the existing native or accessible switch rather than creating a replacement with different behavior.
- Compact, smoothly rounded track with a precise knob and balanced inset.
- Clearly differentiated on/off appearance with enough contrast.
- Smooth native-like thumb movement and subtle tactile feedback when already supported.
- Respect disabled, pending, loading, and error states where those states already exist.
- Provide explicit nearby labels; never rely solely on switch color.
- Preserve actual stored values and show failures/reversions correctly.
- Do not silently enable settings or change defaults.

### Other existing controls

- Radio buttons: balanced outer rings, centered selected dot, clear labels.
- Segmented controls: understated track, well-aligned active surface, consistent padding.
- Tabs: precise active indicators and stable layout.
- Chips: content-driven widths, clear selected states, restrained semantic colors.
- Sliders and steppers: improve track/handle geometry and current-value readability while preserving limits.
- Date selectors and pickers: consistent calendar typography, selected-day styling and touch targets.
- Search fields: refined leading icon, placeholder contrast, existing clear action and keyboard behavior.
- Buttons: consistent height, icon alignment, feedback, disabled appearance, loading behavior, and destructive semantics.

---

## 9. Refine every existing screen and flow

Do not invent new destinations or redesign functional behavior. Apply a coherent styling pass wherever these screens already exist.

| Existing area | UI improvement priority |
|---|---|
| Home/dashboard | Premium card hierarchy, aligned statistics, elegant existing progress indicators |
| Tasks | Refined list cards, readable metadata, sophisticated checklist and status styling |
| Task detail and creation | Strong typography, clean sections, existing fields, clear action hierarchy |
| Attendance | Beautiful existing duration/status cards, legible timestamps, precise clock action presentation |
| HRMS/payroll | Clean employee information, readable existing balances and monetary values, discreet sensitive-data surfaces |
| Projects | Progress, milestones and existing visual summaries with consistent cards |
| Approvals | Clear pending/reviewed states, readable existing decision context and actions |
| Ideas/calendar | Refined existing list, date, timeline and input styles |
| Records/assets | Clean entity details, consistent labels and existing linked-resource cards |
| Inventory/procurement | Accurate quantities, readable status, units, and transaction visuals |
| AI Assistant | Elegant existing chat bubbles, voice visuals, previews, and loading states |
| Communication/notifications | Clear unread hierarchy, timestamps, existing actions and list rhythm |
| Settings/profile | Professional grouped settings rows, icons, ticks, toggles and dividers |
| Authentication | Refined existing form design, spacing and feedback without changing authentication |

Maintain existing navigation routes, tab destinations, screen order, user actions, and current feature availability.

---

## 10. Headers, navigation, sheets, forms and native details

Improve existing headers and bars through consistent height, aligned back controls, readable titles, appropriate safe-area handling, and restrained separators. Refine the existing bottom navigation through crisp icons, clearly distinguishable selected states, proper label spacing, and consistent touch targets—without changing its destinations or behavior.

For existing sheets, dialogs, and overlays:

- Improve corner geometry, padding, backdrop treatment, handle styling, and content alignment.
- Preserve their accessibility, focus behavior, dismissal rules, keyboard accommodation, and Android back behavior.
- Give consequential existing actions a clear hierarchy.

For forms:

- Consistent field labels, borders, text size, supporting text and validation appearance.
- Clearly indicate focus, disabled, error, and required states.
- Preserve existing field values, validation messages, masks, submit semantics and keyboard configuration.
- Do not add new form fields or change defaults.

Use existing iconography uniformly. Align icon stroke weights optically, avoid mixed icon styles, and remove redundant decoration without removing functionality.

---

## 11. Premium microinteractions — existing interactions only

- Subtle press feedback and native-like active states.
- Smooth existing sheet and screen transitions.
- Brief, tasteful checked/selected-state animations (roughly 100–200 ms when appropriate).
- Refined existing loading indicators and visual skeletons that correspond to the real layout.
- Clean visual feedback for existing success, warning and error states.
- Respect reduced motion and device settings.
- Never block work while animation completes, simulate success, or add a perpetual animated background.
- No exaggerated parallax, glow, confetti, bouncing dashboard cards, or unnecessary attention-grabbing effects.
- Reuse existing animation and haptic capabilities if available; do not add a dependency.

---

## 12. Non-negotiable mobile accessibility and performance

- Verify layouts on narrow, standard, large, and differently proportioned Android/iOS devices.
- Respect safe areas, system font scaling, keyboard insets, RTL/localization where supported, and screen reader labels.
- Maintain accessible contrast and logical focus order.
- Prevent pressable-area overlap, clipping, unexpected scroll behavior, and text overflow.
- Avoid image-heavy cards for every list row, expensive blur stacks, nested shadows, and redundant renders.
- Preserve list virtualization, memoization, existing caching, and loading behavior.
- Preserve offline and synchronization states; do not imply server confirmation for queued actions.
- Keep existing security/approval status visible and truthful.
- Do not introduce unrelated performance refactors.

## 13. Anti-generic-design quality rules

Reject the following:

- Every element in a rounded card.
- Huge headings, excessive padding, random badges, floating decorative numbers.
- Neon gradients, cheap glows, overly glossy glassmorphism.
- Arbitrary color combinations or inconsistent icon sets.
- Unreadable circular charts or misleading completion percentages.
- Giant toggles or tick controls misaligned with text.
- Over-designed cards that reduce usable screen space.
- Photos or SVG patterns that obscure business data.
- Duplicate design components for each module.
- Hardcoded sample metrics and fake backend success.
- A beautiful screenshot that cannot operate correctly as a real mobile screen.

## 14. Implementation workflow

1. Inspect the actual mobile repository, applicable AGENTS.md, existing design system, and currently implemented screens.
2. Capture or inspect representative existing screens and identify concrete visual defects.
3. Establish a narrowly scoped list of existing visual components to refine; skip anything not implemented.
4. Improve shared presentation tokens and affected components first, maintaining compatibility with all existing call sites.
5. Apply the card, statistic, control, layout, theme, and motion refinements consistently across currently implemented screens.
6. Review visual parity and functionality of each changed screen using existing real data fixtures or test environments, not new production placeholders.
7. Run available type checks, lint, existing tests, builds, and relevant UI regression tests.
8. Inspect actual rendered results on supported device sizes where the environment permits; verify light/dark theme behavior where available.
9. Fix unintended overlap, clipped content, poor contrast, inconsistent spacing, broken controls, layout regressions, and altered behavior.
10. Report implementation changes with specific files, actual validation evidence, visual before/after observations, intentional deviations, and any checks that could not be executed.

Do not merely return a plan. Implement the permitted UI refinements in the existing mobile source. Do not create a separate demonstration app, web frontend, new feature set, or unrelated deliverable.

## 15. Final acceptance checklist

- [ ] The existing mobile application looks substantially more sophisticated, premium, cohesive, and professionally designed.
- [ ] Existing hero cards have refined composition and selective professional background artwork where appropriate.
- [ ] Existing cards have precise alignment, better spacing, and meaningful hierarchy.
- [ ] Existing statistics use appropriate polished circular, linear, donut, or numerical treatments without fabricated data or redefined metrics.
- [ ] Existing checkboxes, ticks, toggles, buttons, pickers, and selection controls look polished and remain fully functional and accessible.
- [ ] Existing typography and color tokens are applied consistently.
- [ ] All changed layouts and themes are readable and free of accidental overflow.
- [ ] Existing navigation, endpoints, forms, roles, permissions, approvals, and financial semantics are preserved.
- [ ] Existing offline, sync, AI billing, and Phoenix protections remain intact.
- [ ] No unrequested feature, screen, module, metric, navigation destination, dependency, or business logic change was added.
- [ ] Existing relevant tests pass, or failures are documented precisely without claiming verification that did not occur.
- [ ] Any unverified physical-device, rendering, or accessibility checks are explicitly identified.

---

## Final directive

**Improve what Intellix.Bot already has. Do not build anything new beyond strictly necessary presentation-level refinements.**

Make the existing application visually exceptional: beautiful professional cards, sophisticated circular statistics, precise typography, elegant SVG or image-accented backgrounds, premium checkmarks and toggle switches, polished native controls, and consistent mobile interactions.

Preserve every existing business feature and contract. Do not sacrifice truth, accessibility, functionality, performance, security, or operational clarity for decoration.

**Implement a genuinely premium mobile UI, not a complex collection of visual effects.**
