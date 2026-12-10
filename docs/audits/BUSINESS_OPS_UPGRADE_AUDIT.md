# Business Operations, Automation & UX Upgrade — Audit, Gap Matrix and Plan

Date: 2026-12-10 · Branch: `feat/mobile-app` · Status: **PLAN — awaiting owner go-ahead for Phase 1**

This audit was made by reading the schema (`backend/prisma/schema.prisma`, 388 models), the backend modules, the
web routes and the mobile features. "Verified" below means the code path was read end to end; nothing in this
document was confirmed in a running signed-in app unless stated.

## 0. Fixed in this session: department dashboard showed zeros / wrong numbers

| Problem | Cause | Fix |
|---|---|---|
| Department detail "Task Health & Progress" showed 0 % done and 0 overdue | Backend returns `taskStats.progressPercentage`; the page read `dept.metrics.completionRate` and fell back to a client count with `overdueTasks: 0`, `completionRate: 0` | `web-frontend/src/lib/api/departments.normalize.ts` maps the server shape once; detail page uses it |
| Reports tab showed blanks / fell back to overview numbers | Backend returns `{ summary, priorityBreakdown, memberWorkload[{ user, active, completed, overdue }] }`; page read flat fields | `normalizeDepartmentReports`; leaderboard now uses department-scoped `memberWorkload` |
| Members "Active workload" always 0 | Backend sends `activeTasks`, page read `activeWorkload` | `normalizeDepartmentMember` |
| Department list cards: 0 members, 0 tasks, 0 % | List returns `totalMembers` + `taskStats`, cards read `memberCount` + `metrics` | `workspacesApi.getDepartments` normalizes each card |
| Task totals included deleted tasks | `_count.tasks` counted soft-deleted rows | `_count: { tasks: { where: { deletedAt: null } } }` (list + detail) |
| A member's active workload counted tasks from **other workspaces** | `listMembers` task count had no `workspaceId` filter | filter by `dept.workspaceId` |
| Department head e-mail never shown | `manager` select omitted `email` | added `email` |

Verification: backend `tsc -p tsconfig.build.json` 0 errors, `test/unit/departments.service.spec.ts` 9/9; web `tsc --noEmit`
0 errors, new `tests/unit/departments-normalize.test.ts` 6/6. Not yet checked in a signed-in browser. The backend
part goes live only after push + `deploy-backend.sh`; the web part after the Vercel deploy of `main`.

## 1. Feature audit

Legend: **W** working · **I** implemented but incomplete · **B** backend only (no UI) · **U** UI only · **X** missing.

### 1.1 AI task delegation (brief §2)

| Capability | State | Where |
|---|---|---|
| Text → task drafts via central AI Engine | W | `tasks/ai/ai-task-creator.{controller,service}.ts`, `ai/services/ai-engine.service.ts` |
| Voice → transcript → drafts | W | `POST /ai-tasks/transcribe`, `/transcribe/upload`; `ai/core/voice-routing.ts` |
| English / Hindi / Hinglish / any language, output language | W | `AiTaskDraftRequestDto.outputLanguage`, `ai/core/language.ts` |
| Multiple tasks from one instruction, with dependencies (cycle-pruned) | W | `ai-task-drafting.ts` `pruneDependencies` |
| Title, description, assignees, priority, dates, recurrence, checklist, subtasks, custom fields | W | `AiTaskDraftDto` |
| Ambiguous assignee warnings | W | `ambiguousMemberWarnings` (`AMBIGUOUS_ASSIGNEE`) |
| Editable preview, server re-validation, idempotent create | W | `/drafts/validate`, `/create` (`idempotencyKey`) |
| Section regenerate / assist (improve, translate, checklist…) | W | `/drafts/regenerate`, `/assist` |
| Department in draft | I | department catalog is in context; verify it is set on create |
| Ambiguous **date** resolution | I | warnings exist for missing info; no explicit "two candidate dates" warning |
| Quick / detailed / SOP output formats | X | — |
| Workload-aware assignee suggestion | X | `workload` module exists, not used by drafting |
| Completion requirements (evidence rules) in AI draft | X | drafts never set `requiresCompletionProof` |
| Personal + workspace task templates | W | `TaskTemplate.scopeType` PERSONAL/WORKSPACE/DEPARTMENT/PROJECT, `/templates` |
| AI draft from a template | X | — |
| Voice comments with transcription | X | `TaskComment` has no attachment/audio fields |

### 1.2 Completion evidence (brief §3)

| Capability | State | Where |
|---|---|---|
| Required / optional / none; ANY_ONE vs ALL_SELECTED | W | `Task.requiresCompletionProof`, `completionProofMode`, `completionProofTypes` |
| Comment, photo, video, document, file, voice note, link | W | `TaskCompletionProof.proofType` |
| Minimum attachment count | W | `completionProofMinAttachments` |
| Server-side enforcement before completion | W | `task-completion-engine.service.ts` (~L447) |
| Review: approve / changes requested / reject / resubmit, version history | W | `TaskCompletionProof.version`, `status`, `/review` |
| Checklist-item proof | W | `ChecklistItem.proofRequired`, item proof history |
| Task location verification | I | `tasks/location/*`, `TaskLocationVerification` — separate from proof rules |
| GPS + geofence as an evidence requirement | X | — |
| Live camera only / selfie / before + after photo slots | X | — |
| Signature | X | — |
| Custom form fields as evidence | X | custom fields exist for tasks, not for proof |
| Timestamp verification (capture time vs submit time) | X | — |
| Same engine for projects / process stages / field jobs | X | task + checklist only |
| Evidence retention policy, restricted access | I | files go through signed storage; no retention rule |

### 1.3 FMS / process execution (execution strategy phase 2)

| Capability | State | Notes |
|---|---|---|
| Approval workflows with versioned stages | W | `ApprovalWorkflow*`, `approvals` module |
| Automation runs + steps (trigger → condition → action) | W | `automations` (`AutomationRun`, `AutomationRunStep`), Quick Rules UI |
| Process templates with stages, owners, SLAs, parallel branches | X | — |
| Process runs (per order/job) with live stage progress | X | — |
| Visual workflow builder (palette, canvas, inspector) | X | Automation Studio was replaced by Quick Rules (`DEC` in memory) |

### 1.4 Intellix Connect — team chat (brief §5)

| Capability | State | Notes |
|---|---|---|
| DMs, groups, channels, threads, reactions, read state | X | no conversation/message models |
| Realtime transport | W (reusable) | `realtime/gateways/realtime.gateway.ts`, presence, subscriptions |
| Comment threads, mentions, reactions on tasks/projects | W (pattern to reuse) | `TaskComment`, `CommentMention`, `CommentReaction` |
| Mobile push | I | `MOBILE_PUSH_FCM` provider + delivery path exist; device push needs native builds (`REL-BLK-001`) |
| Message → task, `/task`, AI extraction | X | AI task drafting can be reused as-is |
| Automation → channel messages | X | add an action next to `notify.in_app` |
| `/inbox` web route | U (different meaning) | it is a personal task inbox, not chat |

### 1.5 Intellix Learn — LMS (brief §6)

| Capability | State | Where |
|---|---|---|
| Training programs, enrolments, mandatory, due date, progress %, score | I | `HrmsTrainingProgram`, `HrmsTrainingEnrollment`; mobile `HrmsLearningAssetsScreen` |
| Recurrence months, linked skills | I | `recurrenceMonths`, `linkedSkillIds` |
| Skills, employee skills, certifications with expiry | W | `HrmsSkill`, `HrmsEmployeeSkill`, `HrmsEmployeeCertification` |
| Onboarding templates/plans/tasks | W | `HrmsOnboarding*` |
| Courses → sections → lessons, content types, versions | X | — |
| Assessments, question banks, attempts, pass marks | X | — |
| Learning paths, prerequisites | X | — |
| Auto-assign on join / role change | X | onboarding plans exist, no training rule |
| AI outline / summary / quiz, AI tutor scoped to course | X | AI Engine reusable |

### 1.6 Attendance, HRMS, payroll (brief §7)

Attendance 3.0 Parts 01–14 (except 08 hardware, 11 report center, 12 studio) are recorded as complete with tests in
`.ai/PROGRESS.md`; Part 10 joined attendance, leave and payroll (`hrms-attendance-period.service.ts`,
`hrms-payroll-runs.service.ts`). Nothing here should be rebuilt. Open items: scheduled attendance summaries to
managers (check `attendance-automation.service.ts` coverage), training ↔ onboarding/probation link (needs LMS),
and the uncommitted permission-scoping change set in `backend/src/modules/hr*` from another session (see §4).

### 1.7 Platform (brief §8)

| Capability | State | Where |
|---|---|---|
| Central Wallet, holds, spend controls, usage rates/counters/records | W | `saas/core/central-wallet.service.ts` (`consumeIncluded`, `recordUsage`), `wallets.service.ts` |
| AI metering, credits, model control | W | `ai/management/*` |
| Module catalog + entitlements + Super Admin overrides | W | `saas/catalog.ts`, entitlements service |
| Notification channels (in-app, email, WhatsApp, web push, mobile push) | W / I | notifications module; mobile push pending native builds |
| Integrations Hub (incl. Google) | W | `integrations-hub` |

## 2. Gap matrix → work items

| # | Gap | Phase | Size | New tables? |
|---|---|---|---|---|
| G1 | Evidence rule engine v2: GPS/geofence, live-capture/selfie, before/after slots, signature, evidence form fields, capture-time check | 1 | L | extend `TaskCompletionProof` (+ JSON rule on task/template) |
| G2 | Evidence rules on templates + AI drafts | 1 | S | no |
| G3 | AI formats (quick/detailed/SOP), workload-aware assignee hints, date ambiguity warning | 1 | M | no |
| G4 | Voice comments (+ optional transcription, metered) | 1 | M | `TaskComment` attachment columns |
| G5 | Process templates, stages, parallel branches, runs, stage tasks, SLA, evidence per stage | 2 | XL | yes (`Process*`) |
| G6 | Visual builder + run dashboard (web), run list/stage actions (mobile) | 2 | XL | no |
| G7 | Conversations, members, messages, threads, reactions, reads, pins, bookmarks, search | 3 | XL | yes (`Conversation*`, `Message*`) |
| G8 | Message → task link, `/task`, AI extraction, live task cards | 3 | M | `MessageTaskLink` |
| G9 | Automation action `chat.post`, AI summaries | 3 | M | no |
| G10 | Courses/sections/lessons/versions, assessments, attempts, paths, certificates | 4 | XL | yes (extend `HrmsTrainingProgram` → course) |
| G11 | Auto-assignment policies on join/role change; onboarding/probation links | 4 | M | policy table |
| G12 | AI course outline/quiz/tutor (metered) | 4 | M | no |
| G13 | Super Admin: feature flags, quotas, pricing keys for all new meters; owner usage view | 5 | M | catalog rows only |
| G14 | Unified quick-create, global search, mobile employee home | 5 | L | no |
| G15 | E2E: permissions, isolation, idempotency, wallet double-deduction, parallel branches | every phase | L | — |

## 3. Plan by phase (each phase ships independently, behind entitlements/feature keys)

**Phase 1 — AI delegation + evidence (G1–G4).** Additive migration; evidence rule JSON validated by a shared
domain module used by task completion today and by process stages in Phase 2. Web task sheet + review drawer;
mobile completion sheet with camera/GPS/signature capture. Meter transcription through `recordUsage`.
Files: `tasks/services/task-completion-engine.service.ts`, `tasks/dto/task.dto.ts`, `tasks/ai/*`,
`task-templates`, new `tasks/domain/evidence-rules.ts`, web `components/tasks/*`, mobile `features/tasks/*`.

**Phase 2 — process execution (G5–G6).** New `processes` module reusing approvals (approval stages), the
evidence domain (stage completion), tasks (stage tasks) and automations (events). Idempotent run start keyed by
source record; branch join rules; cycle check on save.

**Phase 3 — Intellix Connect (G7–G9).** New `connect` module on the existing realtime gateway; membership-checked
subscriptions; signed file URLs; retention job; reuse AI task drafting for message → task.

**Phase 4 — Intellix Learn (G10–G12).** Extend HRMS training into courses without dropping existing programs
(existing rows become single-lesson courses; data kept). Policy-driven auto-assignment from employee
join/role-change events.

**Phase 5 — UX, Super Admin, billing, security, E2E (G13–G15).**

## 4. Before Phase 1 starts — owner decisions and repo state

1. **Uncommitted work from other sessions** — 244 changed files on `feat/mobile-app` (Graphite v2 mobile set and a
   backend permission-scoping set across `hr`, `hrms`, `rbac`, `user-context`, `productivity-views`,
   `projects`, `workspaces`). These are not recorded in `.ai/HANDOFF.md` as finished. They should be committed or
   parked before new phases land, so each phase is reviewable on its own.
2. **Native capture** — signature pad and live-camera-only capture on mobile may need a new native library
   (`PROPOSED`, per AGENTS.md "no silent tech adoption"); the approved list today is svg, lucide, datetimepicker,
   document picker, haptics.
3. **Chat media** — recorded video messages and voice notes need size/duration limits and a retention default
   (Super Admin setting); propose 25 MB / 3 min / retain until workspace deletes.
4. **Billing keys** — new meters (`ai.transcription.comment`, `ai.connect.summary`, `ai.learn.quiz`, …) get rates in
   Super Admin; no prices are hardcoded.
