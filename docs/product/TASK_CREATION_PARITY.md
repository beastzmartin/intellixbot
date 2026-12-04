# Task Creation — Feature-Parity Matrix (Part 02)

Date: 2026-12-04 · Branch `feat/mobile-app` · Not committed.

The backend contract is `CreateTaskDto` / `CreateUnifiedTaskDto`
(`backend/src/modules/tasks/dto/task.dto.ts`), served by
`POST /workspaces/{id}/tasks/unified`, `POST /task-lists/{id}/tasks` and
`POST /projects/{id}/tasks`. Web and mobile both send this one contract; the
server re-validates every field, workspace membership, project access,
dependency cycles, location policy and the approval workflow.

Legend: **Yes** supported · **New** added in Part 02 · **Fixed** existed but was broken · **After** set on the task after creation · **No** not supported.

## Matrix

| Capability | Backend | Web (`AdvancedAddTaskModal`) | Mobile before | Mobile now (`CreateTaskSheet` + Full Create) |
|---|---|---|---|---|
| Title, description | Yes | Yes | Yes | Yes |
| Quick Create (title only) | Yes | Yes (`QuickCreateTaskModal`) | Yes | Yes |
| Project, task list | Yes | Yes | Yes | Yes |
| Milestone, task group | Yes | Milestone yes | No | No (gap) |
| Status (custom statuses) | Yes | Yes | Yes | Yes |
| Priority | Yes | Yes | Yes | Yes |
| Task type / category | Yes | Yes | No | No (gap) |
| Labels / inline tags | Yes | Yes | Labels | Labels |
| Assignees (multi) | Yes | Yes | Yes | Yes |
| Assignment mode (collaborative / individual), primary assignee | Yes | Yes | No | No (gap) |
| Departments / assign to department members | Yes | Yes | No | No (gap) |
| Teams | **No field on Task** | No | No | No — see limitations |
| Owner | Server sets creator | Implicit | Implicit | Implicit (explained in Followers section) |
| Followers (watchers) | Yes | Yes | No | **New** |
| Reviewer | **No field**; approvers come from the approval workflow | — | — | Approval section explains this |
| Due date, all-day, timezone | Yes | Yes | Yes | Yes |
| Today / Tomorrow / Next week presets | — | Yes (+ This week) | Tomorrow only in list quick-add | **New** (workspace timezone) |
| Start date (validated ≤ due) | Yes | Yes | No | **New** |
| Estimated time | Yes | Yes | Template only | **New** |
| Reminders | Yes | Yes | No | **New** (at due, 15 min, 1 h, 1 day) |
| Subtasks inline | Yes | Yes | Template only | **New** (titles; assignee/priority/due after) |
| Checklists | Yes | Yes | Template only | **New** (one checklist) |
| Recurrence + readable preview | Yes (server generates, idempotent per occurrence) | Yes | No | **New** (daily, weekdays, weekly, monthly, interval, end after N) |
| Dependencies (blocked by / blocking) | **Fixed** (see below) | Yes | No | **New** (search + direction) |
| Location requirement (Part 01 policy v2) | Yes | Yes (map, saved sites, checkpoints) | No | **New** (mode, current-location pin, radius). Saved sites, map pin and checkpoints: **After** |
| Completion evidence (types, any/all, prompt) | Yes | Yes | Template only | **New** |
| Approval required / submit on create | Yes (Approvals module) | Yes | Template flag only | **New** |
| Approval workflow selection | Yes | Yes | No | No (gap; default workflow is used) |
| Custom fields | Yes | Yes | No | No (gap) — `CustomFieldsSection` exists for task detail |
| Attachments | Yes | Yes, **Fixed** (size check, progress, honest failure) | No | **After** (on the task) |
| Links, instructions, visibility, client fields | Yes | Yes | No | No (gap) |
| Templates | Yes | Yes | Yes | Yes (template + Full Create merge; person's values win) |
| AI text / voice → editable preview | Yes | Yes | Yes | Yes (fills the form; nothing is created until Create) |
| Drafts | Server `task-drafts` | Yes | Device + server | Device + server; Full Create settings included, **location site never stored** |
| Idempotency / double-tap guard | Yes (`idempotencyKey`) | Yes | Yes | Yes |
| Requirement summary before submit | — | Partial (section summaries) | No | **New** ("This task will…") |

## Changes in Part 02

### Backend
- `tasks/services/task-create-dependencies.helper.ts` (new) and
  `TasksService.validateCreateDependencies`: the create path used to drop
  unknown, deleted or cross-workspace dependency ids without telling the caller,
  swallow write errors, and never check cycles (only the standalone
  `POST /tasks/:id/dependencies` did). Now, **before the task is written**, each
  referenced task must exist in the same workspace and be viewable by the
  creator; the same task cannot be listed as both blocker and blocked; and a
  link set that would close a blocking loop is rejected with
  `400 DEPENDENCY_CYCLE_DETECTED` (`field: dependencies`). Applies to the
  PostgreSQL and dev-fallback paths. Late write failures are logged, not hidden.

### Web
- Attachments: files over 25 MB are refused at pick time with a message
  (the UI already promised the limit). Uploads after create show per-file
  progress. A failed upload no longer reports "Failed to create task" (which
  invited a duplicate retry); the task is kept and the failed file names are listed.

### Mobile
- `editor/advanced/advancedCreate.ts` (pure state → DTO, validation, presets,
  recurrence preview, requirement summary) and `AdvancedCreateSections.tsx`
  (collapsed sections: Followers; Scheduling and reminders; Subtasks and
  checklist; Recurrence and dependencies; Location requirements; Completion
  evidence; Approval and workflow).
- `CreateTaskSheet`: Today / Tomorrow / Next week presets, "More options (n set)",
  client validation before submit, server field errors mapped onto sections,
  requirement summary, sections sent on all three create routes.

## Verification
Backend `tsc` 0, unit 52/52 suites 468/468 (incl. new dependency spec 6/6). Web `tsc` 0, tests 167/167. Mobile `tsc` 0 in `src/`, tests 1013 passed / 72 skipped (incl. new Full Create spec 10/10), ESLint 0 errors on changed files.

## Known limitations (not done)
1. **Teams** and a **reviewer** role have no field on `Task`. Adding them is a schema change and needs approval; approvers come from the approval workflow today.
2. Mobile Full Create does not yet cover: milestone, task type, assignment mode / primary assignee, departments, approval workflow choice, custom fields, links, instructions, visibility, client fields, saved locations, map pin, checkpoints.
3. Mobile attachments at create are not offered; they are added on the task (existing upload flow).
4. Web upload cancel is "remove before Create" only; an in-flight upload cannot be cancelled (`apiUploadWithProgress` has no abort signal).
5. AI creation resolves names through the server's authorised workspace entities, but neither client yet asks the person to pick between ambiguous matches.
6. No native iOS/Android run, no signed-in UI pass and no live PostgreSQL E2E for this change.
