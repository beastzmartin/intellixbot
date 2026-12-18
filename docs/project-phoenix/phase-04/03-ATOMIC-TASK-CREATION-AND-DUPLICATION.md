# Phase 04 · 03 — Atomic task creation and duplication (PHX-020)

## Status before this phase

Section 06 had already put the task, its subtasks, assignments, hold, approval request and the request's audit entry
in one transaction (`writeNewWork`), added `idempotencyKey` (unique per workspace, owner-bound, P2002 race resolved to
the committed task) and rebuilt copying (structure, checklists and evidence rules copied inside the transaction, proof
never). Its own report left one item open: *checklists, dependencies and repeat rules sent with a new task are saved
after its commit*.

## Confirmed defect (C02)

`createTask` wrote checklists after the commit through `ChecklistsService.createChecklist`/`addItem`, and dependency
links with `.catch(warn)`. Forced failure (a database trigger refusing the checklist insert):

| | Before (HEAD) | After |
|---|---|---|
| HTTP answer | 500 | 500 |
| Task rows seen from another connection | **1** (task without its mandatory list) | **0** |
| Retry with the same `idempotencyKey`, twice at once | answered with the stored task, still without the list | one task, with its list (`[[1]]`) |

## Fix

- `ChecklistsService.prepareNewTaskChecklists` runs the same checks as before (`edit`, `configure` when proof or
  approval is asked, assignee references, workspace checklist policy) **before** the transaction and builds the rows.
- `writeNewTaskChecklists(tx, …)` writes them inside `writeTask`, before the hold is evaluated; dependency links are
  written there too (they were validated up front).
- `afterNewTaskChecklists` keeps the old after-commit effects (progress, `checklist.created` / `checklist_item.added`
  events), so activity and notifications are unchanged.
- `requiresApproval` was already in the create data; the later update is redundant, not a gap.

The repeat rule (`recurrenceRule`) and reminders are still written after the commit with errors swallowed. They do not
govern whether the work may start or be completed, so they were left as they are and recorded.

## Duplication contract (unchanged, re-verified)

Copied: title, description, priority, estimates, subtasks, checklists (definitions, completion reset), evidence rules.
Revalidated: destination list and project, assignees (people the copier may not assign are left off). Never copied:
proof, location verifications, client sign-off, approval decisions, time entries, completion state. Evidence:
`a governed copy is one held task with its structure and rules, and its own empty proof`, `phoenix-scope-postgres`
(PHX-001).

## Addendum 2026-12-15 — repeat rule and reminders (owner decision FD-P4-2)

Decided: a repeat rule and the reminders a creation request asks for are saved with the task or not at all.

- `createTask` (`tasks.service.ts`) writes the recurrence rule and, when `reminders` are given, the reminder rows inside
  `writeTask`, after the approval hold (so reminders go to the people who stay on the task). A failure rolls the whole
  creation back; nothing is swallowed.
- `TaskRemindersService.syncRemindersForTask` takes an optional transaction (`db`). Inside one it throws on any failure
  instead of logging it. Reminders are rows the existing reminder worker picks up; nothing is sent inside the
  transaction, and no job, queue or worker was added.
- Default reminders (none asked for, derived from settings) stay after the commit; a failure is now logged with the task
  id instead of being dropped silently. They do not undo a task.
- Retries: the idempotency key still decides. A rolled-back attempt left nothing, so the retry creates task, rule and
  reminders once; a retry after success returns the same task (`deduplicated: true`) and writes nothing.

Evidence (PostgreSQL, forced with a trigger): `a repeat rule that cannot be saved undoes the task…`, `reminders asked
for that cannot be saved undo the task…`. On the previous code both creations answered 201 and kept the task without
its rule or reminders.
