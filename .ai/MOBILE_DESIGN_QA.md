# Intellix.Bot Mobile Design QA (canonical)

> `CANONICAL` (`DEC-326`). Run this for every mobile UI change before reporting it done. Paste the filled checklist (or a link to it) into the task report / `.ai/CURRENT_TASK.md` entry.
> **Never mark an item passed without evidence.** Evidence = a file/line reference, a test name with result, a screenshot path, a computed ratio, or a command output. "Looks fine" is not evidence. Items that could not be checked are marked `NOT CHECKED` with the reason (for example "device pending").

## 1. Design acceptance checklist (20 items)

| # | Item | Pass criteria | Evidence examples |
|---|---|---|---|
| 1 | Canonical language | Follows `MOBILE_DESIGN_SYSTEM.md`, rules and the screen spec; deviations recorded as decisions | spec section cited |
| 2 | Tokens only | No raw hex / rgba / off-scale sizes in changed feature files | `grep -nE "#[0-9a-fA-F]{3,6}\b" <files>` = 0 |
| 3 | Hierarchy | One primary focus per screen; title → status → action order; ≤ 2 weights per component | screenshot |
| 4 | Vector icons | Lucide via `Icon`/`Glyph`; on-scale sizes; stroke 1.75; no emoji/text glyph icons | grep for emoji / `›▾✕←` = 0 |
| 5 | Density | First viewport (390 × 844) shows real content/action; rows ≤ 3 metadata items | screenshot at 390 × 844 |
| 6 | No decoration / slop | Zero `ANTI_AI_SLOP_RULES` violations (S1–S22) | rule-by-rule note |
| 7 | Reuse | Existing components used per `MOBILE_COMPONENT_STANDARDS.md`; no duplicate primitives | import list |
| 8 | Spacing | 4-pt grid steps only; screen padding 16/20; section gaps 24/32 | grep `margin|padding` values |
| 9 | Dynamic type | Holds at 200% font scale: no clipping/overlap | screenshot or test with `fontScale` |
| 10 | States | Loading, refresh, empty, filtered-empty, partial, offline, error, denied, mutation success/fail all handled where reachable | test names / screenshots per state |
| 11 | Real data | Every number/chart maps to an API field; no hardcoded, sample or invented values | field → endpoint list |
| 12 | Functionality preserved | Same API calls, offline behaviour, validations; existing tests pass | `npm test` result |
| 13 | Permissions preserved | Same capability checks; no role-name gating; module gating per nav §1.1 | diff of `useCapability` usage + `npm run check:permissions-drift` |
| 14 | Small and large screens | 320 pt and 430 pt widths and tablet `maxContent` without overflow | screenshots at 320, 390, 430, 768 |
| 15 | Gestures | Pull-to-refresh, sheet drag-to-close, swipe actions mirrored by visible actions | manual note |
| 16 | Keyboard & safe area | Focused field + submit visible with keyboard; safe-area insets respected (notch, home indicator) | screenshot with keyboard |
| 17 | Accessibility | Roles/labels/states, 48 targets, contrast table, colour not sole signal, chart text alternatives | test + a11y tree read |
| 18 | Performance | Unbounded lists virtualised; memoised rows; no jank on scroll | code reference + profile note |
| 19 | Contracts & build | `npm run typecheck`, `npx eslint src tests --ext .ts,.tsx --quiet`, `npm run check:api-drift`, `npm run check:permissions-drift`, `npm test -- --runInBand` | command outputs |
| 20 | Device inspection | Viewed in the web preview (`npm run web:preview:live`, 390 × 844, light + dark) **and** on a device/simulator when native builds exist | screenshots; device = `NOT CHECKED (native pending)` until `REL-BLK-001` closes |

Commands run from `mobile-frontend/`.

## 2. 100-point rubric

Score after the checklist. Each category scored 0–max with a one-line justification.

| Category | Max | What earns full marks |
|---|---|---|
| Visual quality | 15 | Calm white canvas, clear hierarchy, aligned grid, no slop |
| UX | 15 | One job per screen, thumb-zone actions, progressive disclosure, honest copy |
| Consistency | 15 | Same components, tokens, icon sizes, spacing and patterns as sibling screens |
| Typography | 10 | Scale roles respected, tabular numerals, sentence case, dynamic type |
| Dashboard / data presentation | 10 | Real data, right widget for the data, readable charts with text alternatives |
| Accessibility | 10 | Checklist item 17 fully evidenced |
| Component reuse | 10 | No new primitives where one exists; inventory updated |
| Performance | 10 | Virtualised lists, memoisation, light renders |
| Icons / SVG | 5 | Scale, stroke, wrappers, no emoji |
| **Total** | **100** | Target **≥ 90** |

### Gate rules (override the score)

A change **fails** regardless of score if any of these is true:
- Security regression (secret exposure, tenant leakage, bypassed server authorisation).
- Accessibility blocker (text contrast below AA, unlabeled interactive control, target < 44, information by colour only).
- Functionality regression (changed API call, broken flow, failing test, lost offline behaviour).
- Permission regression (UI offers an action the capability denies, or hides one it allows without a module reason).
- Fabricated data (S13).

## 3. Report format

```
Design QA — <screen/component> — <date>
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 device dynamic type, #20 device) — evidence below
Rubric: 91/100 (Visual 14, UX 14, Consistency 14, Type 9, Data 9, A11y 8, Reuse 10, Perf 9, Icons 4)
Gates: none failed
Evidence: <list>
```
