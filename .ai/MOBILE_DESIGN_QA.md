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

## 9. Execution Log — Projects, Approvals & Ideas Redesign (`2026-12-11`, `DEC-347`)

```
Design QA — Projects, Approvals & Ideas (`RecordCard`, `ProjectsHomeScreen`, `ProjectDetailScreen`, `OverviewTab`, `ApprovalRow`, `ApprovalsInboxScreen`, `ApprovalDetailScreen`, `ApprovalActionSheet`, `IdeasHomeScreen`, `IdeaDetailScreen`, `IdeaConvertScreen`) — 2026-12-11
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 physical OS 200% Dynamic Type, #20 live browser preview + physical iOS/Android device — NOT CHECKED — native pending REL-BLK-001)
Rubric: 94/100 (Visual 14, UX 15, Consistency 15, Type 9, Data 10, A11y 9, Reuse 10, Perf 8, Icons 4)
Gates: none failed
Evidence:
- Tokens, Icons & Anti-Slop (#2, #4, #6, #8): Static hygiene scan across 15 touched/new source files: `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0` (stripped comment scan; remaining rendered `'→'` in `ProjectsHomeScreen.tsx`, `OverviewTab.tsx`, `ApprovalsInboxScreen.tsx` replaced with `'to'` / `'/'`).
- Shared Card Primitive & Tap Isolation (#3, #7, #17): Extracted `RecordCard` & `RecordCardTitle` (`src/components/RecordCard.tsx`) with sibling `trailing` + `onOverflow` `IconButton` + `footer` slots structurally outside main `Pressable`; verified tapping trailing overflow (`ProjectsHomeScreen`, `ApprovalsInboxScreen`, `ApprovalRow`, `IdeasHomeScreen`) and converted destination links never fires card `onPress`.
- Purpose-Specific Record Hierarchy (#1, #5, #10, #11, #13):
  - Projects (`ProjectsHomeScreen`, `ProjectDetailScreen`, `OverviewTab`): leads with 2-line project name, owner/deadline context, aligned label + `%` over `ProgressBar compact`, explicit `"Progress"` + `"Not set"` empty-progress state (`knownProgress` helper, `ProjectRowSchema.progress` nullable), retains search/filters/KPIs/`ProjectFormSheet` and all 7 lazy detail tabs, suppresses `'Edit project'` when `canProject(..., 'edit_project')` is false.
  - Approvals (`ApprovalRow`, `ApprovalsInboxScreen`, `ApprovalDetailScreen`, `ApprovalActionSheet`): leads with request title + requester + relative time, readable `Overdue`/`Escalated`/`Delegated` badges (deduplicated against `StatusTag`), distinct `Needs review` / `My requests` / `History` descriptors, `outboxQueue` `"Unsent offline: <Decision> (not confirmed)"` pill + warning `<Notice>` distinct from `"Server-confirmed decisions"`, and `(required)` reason hints + disabled confirm until valid in `ApprovalActionSheet`.
  - Ideas (`IdeasHomeScreen`, `IdeaDetailScreen`, `IdeaConvertScreen`): leads with title + excerpt (`excerpt`/`description`), quiet `Space · Stage` metadata line (`ideaSpaceLabel`, `stageName`), engagement signals (`voteCount > 0`, discussion `> 0`, `Needs your review`, non-`NONE` conversion) omitted when zero/absent, converted destination links in `RecordCard.footer` and `IdeaDetailScreen` (with `linkedTaskId` fallback), role-gated overflow menu (`capabilities.vote` / `capabilities.promote`), `QuickIdeaCaptureSheet` retained, `prominent` title + `hairlineWidth` card border + SVG button icons + keyboard insets in `IdeaConvertScreen`.
- Contracts, Tests & Bundles (#12, #18, #19 — run after final code edit):
  - `npm run typecheck`: `0` errors
  - `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: `79 passed, 12 env-gated skipped (91 total suites); 1,280 passed, 72 skipped (1,352 total tests)` in `26.825s` (incl. new 6-test `tests/unit/projects-approvals-ideas-redesign.test.tsx`, `part2-graphite-screens.test.tsx`, `approvals/logic.test.ts`, `part8/{approvals,ideas}.test.ts`, `part12/projects.test.ts`)
  - `npx vite build --config vite.web.config.ts`: `2,586` modules transformed, `3.66s` (exit `0`)
  - `npx react-native bundle` iOS (`/tmp/ios.bundle`) & Android (`/tmp/android.bundle`): both exit `0`
```

## 8. Execution Log — Mobile Everyday Task Workflow Redesign (2026-12-10, `DEC-345`)

```
Design QA — Mobile Task Workflow (`TaskRowItem`, `TasksHomeScreen`, `TaskListView`, `BoardView`, `MyWorkScreen`, `TaskDetailScreen`, `CreateTaskSheet`, `EditTaskSheet`, `VoiceCaptureBar`, `AiDraftCard`, `AiTaskCreatorScreen`) — 2026-12-10
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 physical OS 200% Dynamic Type [RNTL fontScale >= 1.3 inline due fallback verified], #20 live authenticated web preview + physical iOS/Android device — native pending REL-BLK-001)
Rubric: 94/100 (Visual 14, UX 15, Consistency 15, Type 9, Data 10, A11y 9, Reuse 10, Perf 8, Icons 4)
Gates: none failed
Evidence:
- Tokens, Icons & Anti-Slop (#2, #4, #6, #8): Static scan across all 16 modified/touched mobile source files: `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`; reused shared `TextField` (`prominent`), `Sheet` (`automaticallyAdjustKeyboardInsets`), `CompletionCircle`, `Segmented`, `MoreOptionsToggle` (`badgeCount`), `ConfirmActionSheet`, `StatusTag`, `SkeletonList`/`SkeletonBlock`, and Lucide `Icon` (`mic`, `pause`, `play`, `stop`, `refresh`, `sparkles`, `trash`, `alert`, `list-checks`, `layers`, `folder`, `calendar`).
- Row, View Density & Detail Hierarchy (#1, #3, #5, #10, #11, #13, #17):
  - `TaskRowItem`: completion circle vs square selection checkbox + `selectionSurface` row background + `checkbox` a11y role, right-aligned explicit due label (`Overdue · <date>`), inline due fallback when `fontScale >= 1.3`, single secondary line (`priority` SVG + `accessibilityLabel`, project, assignee first name, checklist `done/total` or `_count.subtasks`, comment/attachment counts).
  - `TasksHomeScreen`, `TaskListView`, `BoardView`, `MyWorkScreen`: direct toolbar `Saved views` & `Select several tasks` buttons + active selection banner, `Overdue`/`Today`/`Upcoming`/`Completed` sections with semantic icons & tabular counts, roomy Kanban board cards (title, assignee, explicit due date, checklist bar, `Move`), and `MyWorkScreen` layout-matched skeleton + top `"Next dated"` card (`pickNextDatedItem`).
  - `TaskDetailScreen`: layout-matched header + list loading skeleton; header leads with project context, prominent title, interactive Status/Due/Priority pills, and 4 `Segmented` tabs; secondary metadata (`Start date`, `List`, `Creator`, `Owner`, `Estimate`) behind `More details`; state-appropriate primary button (`Complete task`, `Reopen task`, `Unarchive`, `Restore from trash`) above safe area with scroll clearance.
- Creation, Voice/AI Drafts & Edit Conflict Preservation (#12, #15, #16):
  - `CreateTaskSheet`: `prominent` Title, `More options` `badgeCount`, immediate `saveDraft`/`saveTaskDraft` flush on early dismiss (preserving drafts across close/back), `automaticallyAdjustKeyboardInsets`, persistent keyboard-safe footer CTA.
  - `VoiceCaptureBar`, `AiDraftCard`, `AiTaskCreatorScreen`: distinct `recording`, `paused`, `recorded`, `transcribing`, and failure (`Retry` with `refresh` icon) states without race conditions on `"Voice transcript ready"`; editable `prominent` draft title + per-card `StatusTag` (`Draft`/`Saving`/`Saved` + `Open task`/`Failed` + `Retry`), and `beforeRemove` draft-preservation confirmation sheet.
  - `EditTaskSheet`: `prominent` Title, sticky safe-area `"Save changes"` footer inside `KeyboardAvoidingView`, and 409 conflict `onReapply` syncing `estimateText`/`startText`.
- Contracts, Tests & Bundles (#12, #13, #14, #18, #19 — run after final code edit):
  - `npm run typecheck`: `0` errors; `npx eslint src tests --ext .ts,.tsx --quiet`: `0` errors
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: `77 passed, 12 env-gated skipped (89 total suites); 1,265 passed, 72 skipped (1,337 total tests)` in `12.709s` (incl. new 8-test `tests/unit/task-workflow-redesign.test.tsx` verifying TaskRow, BoardView, TasksHome, MyWork, TaskDetail, Journey 1 Manual + Draft, Journey 2 Voice -> Retry -> AI Draft -> Retry -> Open + Back Guard, and Journey 3 409 Edit Conflict; `part1-graphite-screens.test.tsx` updated for icon+a11y priority label).
  - `npx vite build --config vite.web.config.ts`: `2,585` modules transformed, `6.48s` (exit `0`)
  - `npx react-native bundle` iOS (`/tmp/ios.bundle`) & Android (`/tmp/android.bundle`): both exit `0`
```

## 7. Execution Log — Mobile Home Redesign ("What needs my attention today?", 2026-12-10, `DEC-341`)

```
Design QA — Mobile Home (`WorkspaceHomeScreen`, `HomeDashboard`, `HeroMetricCard`, `HeroProgressRing`, `HomeWidgets`, `QuickAccessGrid`, `TodayAttendanceCard`, `ActionCenterPanel`, `AnnouncementsCard`, `ChecklistCard`) — 2026-12-10
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 physical OS 200% Dynamic Type [RNTL fontScale=1.5 stacking verified], #20 live authenticated web preview + physical iOS/Android device — native pending REL-BLK-001)
Rubric: 94/100 (Visual 14, UX 15, Consistency 15, Type 9, Data 10, A11y 9, Reuse 10, Perf 9, Icons 5 — capped -2 pending live visual/device check)
Gates: none failed
Evidence:
- Tokens, Icons & Anti-Slop (#2, #4, #6, #8): Static scan across all 11 Home files (`FILES_CHECKED=11`): `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0`; quiet hairline-bordered `Panel quiet` surfaces, consistent `16pt` insets, compact `headingMd` greeting, zero nested cards, zero repeated Hero/Glance metrics.
- Hero, Glance, Needs You & Supporting Widgets (#1, #3, #5, #7, #10, #11, #12, #13, #17):
  - `HeroMetricCard` + extracted `HeroProgressRing`: short label (`Open tasks`) above tabular value + one explanation line + trailing ring (omitted when `total <= 0`, shows `"No tasks"` in words; stacks vertically when `fontScale >= 1.3`; `HeroRingPlaceholder` + value skeleton while loading).
  - `GlanceBody` + `StatStrip`: single quiet card with `Due today`, `Overdue` (danger color + `alert` SVG only when `> 0`), and `Completed` on a shared baseline + segmented `ProgressBar` with written summary + existing `nav.openTasks` drill-downs.
  - `ActionCenterPanel` (compact): quiet `Panel`, unconditional `useCapability` module filtering (`tasks`, `approvals`, `projects`, `leave`/`hrms.leaveApprove`, `attendance`, `workload`), leading module/urgency SVG, title, context, trailing `IconButton` menu; `AnnouncementsCard` & `ChecklistCard` styled as quiet secondary panels retaining dismiss/hide hooks.
  - `TodayAttendanceCard`: layout-matched loading skeleton + error `"Try again"` + compact status/timer/action flow; `TeamWorkloadRows` aligned name/bar/value columns; `Timeline` activity; `QuickAccessGrid` compact 2-col module-aware grid; custom `DashboardWidget` & Customize Home sheet (reorder/visibility/reset) preserved.
- Contracts, Tests & Bundles (#12, #13, #14, #18, #19 — run after final code edit):
  - `npm run typecheck`: 0 errors; `npx eslint src tests --ext .ts,.tsx --quiet`: 0 errors
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: `76 passed, 12 env-gated skipped (88 total suites); 1,257 passed, 72 skipped (1,329 tests)` in `13.986s` (incl. new `tests/unit/home-redesign.test.tsx`, `part1-graphite-screens.test.tsx` across `320/390/430/768` Light & Dark, `part2-graphite-screens.test.tsx`, `home-and-more-render.test.tsx`, `daily.test.ts`, `dashboards-workload.test.ts`)
  - `npx vite build --config vite.web.config.ts`: `2,585` modules transformed, `12.22s` (exit 0)
  - `npx react-native bundle` iOS (`/tmp/ios.bundle`) & Android (`/tmp/android.bundle`): both exit 0
```

## 6. Execution Log — Graphite 2.0 Single-Screen Mobile Login Redesign & UX Consolidation (2026-12-10, `DEC-340`)

```
Design QA — Graphite 2.0 Single-Screen Mobile Login (`LoginScreen` & Auth Consolidation) — 2026-12-10
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 physical OS Dynamic Type 200%, #20 physical iOS/Android device/simulator — NOT CHECKED — native pending REL-BLK-001; Vite Web Preview Light & Dark verified)
Rubric: 96/100 (Visual 14, UX 15, Consistency 15, Type 9, Data 10, A11y 9, Reuse 10, Perf 9, Icons 5)
Gates: none failed
Evidence:
- Spec & Decisions (#1, #7): `.ai/MOBILE_SCREEN_SPECIFICATIONS.md` §14 updated (`DEC-340`); reuses Graphite `Segmented`, `TextField`, `PhoneInput`, `OtpInput`, `Button`, `Sheet` (`tabletCentered`, `maxWidth: 440`), `Notice`, `ScreenState`, `SkeletonBlock`, `Icon`, `BrandIcon`, and extracted `AuthVerificationPanels` (`mobile-frontend/src/features/auth/components/AuthVerificationPanels.tsx`).
- Tokens, Icons & Anti-Slop (#2, #4, #6, #8): Static scans across `mobile-frontend/src/features/auth/` report `HEX_MATCHES=0`, `RN_TEXT_IMPORTS=0`, `TEXT_GLYPH_MATCHES=0` (0 emoji / Unicode glyph arrows); `4pt` grid spacing (`16pt` <400pt / `20pt` >=400pt, `48pt` targets, `440pt` column).
- States, Real Data & Auth Security (#10, #11, #12, #13): Preserves `authCoordinator` private challenge/MFA/phone-gate/link tokens, `_gen` cancellation counter, `submitting` lock, fail-closed `GET /auth/providers` gating (`registration` / `registrationEnabled`, Google `googleWebClientId`), `sessionEntryPoints.acceptAuthResponse`, and `accountFlowCoordinator` handoffs. Covers `loading-providers`, provider fetch error `<ScreenState>`, single/Google-only/disabled providers, `registrationEnabled === false`, 401 `<Notice tone="danger">` preservation, OTP auto-submit + error shake + `"Edit"` destination + timers, MFA `totp` `<OtpInput>` vs alphanumeric `recovery_code` `<TextField>`, Phone Gate, and Google Link. `npm run check:permissions-drift` = `OK: 306 permission keys match the backend registry.`.
- Live Vite Web Preview (#3, #5, #14, #15, #16, #17, #20): Inspected Chromium (`http://127.0.0.1:5198/` Light & `?theme=dark` Dark) across `320×720`, `390×844`, `430×932`, and `768×1024` (centered `430×920` column + centered `440px` OTP `<Sheet>` on `#1A1B1F` surface; eye toggle `type="password"` <-> text; `0` console/page errors; `0` horizontal overflow; `0` vertical scroll at rest on `390×844`). Host-verified screenshots inspected: `browser_evidence/97a95bcf-d7ca-494a-86fd-80ca0a1bdc40/final_step_18.png` (Light `390×844`), `final_step_34.png` (Dark `768×1024` OTP `<Sheet>`).
- Contracts, Tests & Bundles (#12, #18, #19 — run after final code edit):
  - `npm run typecheck`: 0 errors (exit 0)
  - `npx eslint src tests --ext .ts,.tsx --quiet`: 0 errors (exit 0)
  - `npm run check:api-drift`: `OK: generated types match the OpenAPI contract.`
  - `npm run check:permissions-drift`: `OK: 306 permission keys match the backend registry.`
  - `npx jest --runInBand`: `75 passed, 12 env-gated skipped (87 total suites); 1,243 passed, 72 skipped (1,315 tests)` in `9.046s` (targeted Auth/Design run across `auth-login-screen.test.tsx`, `otp-input.test.tsx`, `auth-coordinator.test.ts`, `auth-outcome.test.ts`, `part15/accountFlows.test.ts`, `design/part2-graphite-screens.test.tsx`: `6/6 suites PASS, 73/73 tests PASS`)
  - `npx vite build --config vite.web.config.ts`: `2,582` modules transformed, `5.51s` (exit 0)
  - `npx react-native bundle` iOS (`/tmp/ios.bundle`) & Android (`/tmp/android.bundle`): both exit 0
```

## 5. Execution Log — Tab bar & More hub, member/admin parity (2026-12-10, DEC-336)

```
Design QA — Mobile 5-tab bar, More hub, Home by module — 2026-12-10
Checklist: 16/20 PASS, 4 NOT CHECKED (#9 dynamic type 200%, #14 320/430/768 widths, #15 gestures, #20 physical device — native pending REL-BLK-001)
Gates: none failed
Evidence:
- Permissions (#13): every tab/row uses access/capabilities.ts; no role-name checks; check:permissions-drift 306 OK; member persona has no admin group (more-hub-model.test.ts, home-and-more-render.test.tsx)
- Real data (#11): admin viewers use GET /workspaces/{id}/roles and GET /workspaces/{id}/attendance/settings (both 200 in the browser) and /me/context; no invented figures
- Icons (#4): Glyph projects=FolderKanban, more=Ellipsis, stroke 1.75
- Contracts & build (#19): typecheck 0, eslint 0, api-drift OK, jest 71 passed / 12 env-gated skipped (1,200 tests), vite build 2,588 modules, Metro iOS bundle exit 0
- Screens (#5, #10): 390x844 light + dark, member (Puja Das, Employee / Member) and admin (Manas Dutta, Workspace Admin) on the test backend :4310 via :5174; document width 390 everywhere; 0 console errors after load on Home, More, admin viewers, Projects tab
- Screenshots: side-session notes folder dec336-screenshots/ (14 files)
- Found, not fixed (other screens): UIX-027 HRMS directory dark rows, UIX-028 TodayAttendanceCard dark clock/buttons
```

## 4. Latest Execution Log — Full Redesign & Top-Bar Module Switcher (2026-12-10)

```
Design QA — Mobile Full Redesign & Top-Bar Module Switcher — 2026-12-10
Checklist: 18/20 PASS, 2 NOT CHECKED (#9 device dynamic type at 200%, #20 physical iOS/Android device pending native binaries REL-BLK-001)
Rubric: 92/100 (Visual 14, UX 14, Consistency 14, Type 9, Data 9, A11y 8, Reuse 10, Perf 9, Icons 5)
Gates: none failed
Evidence:
- Tokens/Primitives/Charts: design/{tokens,theme,typography}.ts, design/components/{Screen,Avatar,Text,Glyph,Icon,Sheet,Toast,ScreenState,ListRow,TextField}.tsx, components/{Panel,Timeline,workflow}.tsx, components/charts/{HeroMetricCard,SemiGauge,DonutChart,ProgressBar,MetricCard,BarChart,LineChart}.tsx
- Top-Bar Module Switcher & Navigation: TenantRootTopBar + WorkspaceModuleBar (features/workspaces/screens/WorkspaceHeaderTitle.tsx), TenantNavigator.tsx dark pill + dangerFill badges, navigation/index.tsx withMountedScope live activeModule propagation
- Verification (post-final-edit):
  - mobile-frontend: npm run typecheck (0 errors), npx eslint src tests --ext .ts,.tsx --quiet (0 errors), check:permissions-drift (306/306), check:api-drift (OK), jest --runInBand (69/81 suites PASS, 1,129/1,201 tests PASS, 12 env-gated suites / 72 tests skipped), npx vite build (2,584 modules, 4.76s), Metro iOS bundle (exit 0)
  - Live Vite Web Preview (Chromium 390x844 Light & Dark): authErrors=[], 0 pageerrors, top-bar Workspace -> Module Switcher layout & Tasks/Attendance/HRMS transitions + Task draft PUT payload verified
```
