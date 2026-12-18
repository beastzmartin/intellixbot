# Mobile Parts 3 & 4 — Advanced Task Management, AI Task Creator & Task Execution

Date: 2026-12-18 (continues the Parts 1 & 2 pass). Branch `fix/bugs-and-misc-improvements`.
**Uncommitted, not pushed, not deployed, not run on any device** (no Android SDK, Xcode or CocoaPods on
this Mac; the browser preview launcher is blocked by macOS folder access).

## Verification levels

| Level | Done |
| --- | --- |
| Static (tsc, ESLint) | yes, mobile and backend |
| Mobile unit/render (Jest, mocked native) | yes |
| Backend on real PostgreSQL 16 (`task_management_hierarchy_test`) | yes, for the backend changes |
| Emulator / simulator / physical device | **no** |

Parts 1–2 re-verified first: mobile `tsc` 0, Jest 99 suites / 1,458 tests passing (unchanged).

## Audit findings re-checked

The original audit (Sections 4B/5C/6B) says templates, standalone checklists, archive/trash and advanced
settings are missing on mobile. **That is stale.** Current source already has: Templates screen
(list/create/rename/toggle/delete, create-from-template), Checklist Review queue, Archive and Trash views
(bulk unarchive, restore from trash), Inbox, Board and List layouts, bulk selection with per-task outcome
and retry, saved views, recurrence form with series edit scopes, reminders and reminder logs, completion
readiness sheet, proof submission and review, evidence rules v2, time tracking, dependencies/relations,
subtasks, checklists with offline toggles, comments with voice notes and mentions, activity and watchers,
AI task creator (text and voice) inside New task, and the AI text action menu.

## Part 3 — Advanced native task management

### Feature parity matrix (native vs backend/Web)

| Area | Status | Notes |
| --- | --- | --- |
| My Tasks / Created by me / All | Working | existing |
| Assigned by me / Watching / Team | **Added** | server `mineMode` ASSIGNED_BY_ME, FOLLOWING; `scope` DEPT; org views hidden in personal workspaces |
| Today / Upcoming (7 days) / Overdue / Completed | Working | due and completion filters |
| Recurring / Needs proof / Approval state filters | **Added** | `isRecurring`, `requiresCompletionProof`, presets AWAITING_APPROVAL / CHANGES_REQUESTED |
| Favorites | Unsupported | no task favourites exist on the server or Web |
| Inbox | Working | |
| List, Board views | Working | status columns from workspace statuses |
| Calendar / Agenda view | Missing (Planned) | due-date grouping in List covers agenda use; no calendar screen |
| Search (debounced, server-side), saved views | Working | |
| Labels / custom fields / dependency filters | Partial | server supports them; mobile filter sheet does not offer them yet |
| Bulk complete / archive / unarchive / trash / assign / label / move | Working | partial-success report + retry failed |
| Recurrence (daily…yearly, custom, end date/count, series edit scope) | Working | |
| Templates | Working (basic fields) | rich template authoring on Web |
| Standalone checklists | Partial | review queue on mobile; standalone checklist authoring on Web |
| Archive / Trash | Working; permanent delete Web-only | |
| Task settings (statuses, fields, policies) | Web-only | admin controls not exposed on mobile |
| Offline task patch / checklist toggle / comments | Working | per account + workspace outbox (Part 1) |

### Bugs fixed

1. **Duplicate recurring occurrences across backend instances (A6, backend).** The only guard was a
   process-local `Set`; the rule update and the `TaskOccurrence` insert ran after the task was created
   and swallowed their errors. Now a conditional `UPDATE … WHERE occurrenceCount = <read value>` claims the
   occurrence before anything is created; a caller that loses the race returns the winner's occurrence;
   if the task insert fails the claim is released. Failures to record the occurrence are logged, not
   swallowed. Proven on PostgreSQL with three concurrent generations → one task, one occurrence, one
   rule advance, and the series continues afterwards.
2. Mobile task views limited to three scopes although the server supports more (now six + filters).

## Part 4 — Task creation and execution

### Bugs fixed

1. **Workload confirmation could never be confirmed on the assignees endpoint (backend + mobile).**
   `POST /tasks/:id/assignees` enforced the CONFIRM workload policy but `AssignTaskDto` had no
   override field, so neither app could assign an overloaded person under that policy. Added
   `overrideOverloadWarning` (BLOCK still never overridable).
2. **Hard-coded `overrideOverloadWarning: true` on task update (audit finding, backend).** Now
   `dto.overrideOverloadWarning !== false`: a client that sends `false` gets
   `WORKLOAD_CONFIRMATION_REQUIRED`; omitting the field keeps older clients (current Web edit flows)
   working unchanged. Full enforcement for Web needs Web edit flows to adopt the flag (not done: Web
   is out of scope).
3. **Mobile never handled `WORKLOAD_CONFIRMATION_REQUIRED`.** New task, Edit task and the assignee sheet
   now ask "Assign anyway?" and resend once with the override (new idempotency key on create, since the
   refused request created nothing).

### Features added

- **Advisory AI proof summary (B3)** for reviewers in the proof panel, using the existing
  `POST /workspaces/:ws/tasks/:id/proofs/ai-summary` (central AI engine, limits and billing). Requested
  only on tap, shows the server's advisory notice and the files it did not analyse, kept apart from the
  Accept / Request changes / Reject buttons, never changes the proof.

### Verified working, not changed

AI task creator (text, voice, audio file — audio picker and Bengali fixed in Part 1), entity resolution
against workspace data, editable preview before create; completion readiness from the server
(`/completion-readiness`) with Submit for review vs Complete; proof capture/upload/review; subtasks,
dependencies and relations; checklist execution with reviewer approval; time tracking; comments,
mentions, voice notes, realtime updates; approvals from the approvals module.

Not re-verified in this pass (no change made): ACTIVATE_DEPENDENTS with CANCELLED/RELATED_TO, checklist
concurrency/`proofSubmission`, concurrent timer start/stop and reminder dedup across instances (the
reminder poller has no cross-instance claim visible in `task-reminders.service.ts`; needs a dedicated
review).

## Shared backend changes (documented API changes)

| Change | Compatibility |
| --- | --- |
| `AssignTaskDto.overrideOverloadWarning?: boolean` | additive; default unchanged (CONFIRM enforced) |
| `UpdateTaskDto.overrideOverloadWarning?: boolean` | additive; omitted = previous behaviour |
| Recurrence generation claim (`tasks.service.ts generateNextRecurrenceOccurrence`) | no schema change, no migration |
| OpenAPI re-exported; mobile generated types regenerated | drift check OK |

## Security verification

- New views use the same `POST /tasks/query`, which applies scope after read access; results are filtered
  to the confirmed workspace on the client as before.
- Workload overrides are re-evaluated by the server on every request; BLOCK cannot be overridden.
- Proof AI summary is server-gated to reviewers (`task.approve`) and the mobile card is shown only with
  the `tasks.approve` capability.

## Test results

| Suite | Result |
| --- | --- |
| Backend `tsc -p tsconfig.build.json` | 0 errors |
| Backend PG e2e `mobile-p34-recurrence-workload-postgres` (new) | 4/4 |
| Backend PG e2e `completion-engine-2-postgres` | pass |
| Backend PG e2e `task-lifecycle-approvals-postgres` | 37/38 in the full run; the one failure (notification retry workers) passes alone — timing flake, unrelated |
| Backend unit `part08b-scheduling-recurrence-proof-location-gates` | 7/7 |
| Mobile new `tests/unit/tasks/mobile-p34-tasks.test.tsx` | 9/9 |
| Mobile full suite | 100 suites passed / 12 live skipped; 1,467 tests passed, 0 failed |
| Mobile tsc / ESLint errors / API drift | 0 / 0 / OK |
| Android / iOS builds, devices | not run |

## Remaining blockers / next work

1. Device and simulator verification of all task screens (toolchains absent here).
2. Calendar/agenda screen; label, custom-field and dependency filters in the filter sheet.
3. Standalone checklist authoring and task settings on mobile (Web-only today).
4. Web edit flows should send `overrideOverloadWarning: false` and handle the confirmation, to close
   the CONFIRM bypass on Web.
5. Cross-instance claim for the task reminder poller; re-verify ACTIVATE_DEPENDENTS, checklist
   concurrency and timer races on PostgreSQL.
