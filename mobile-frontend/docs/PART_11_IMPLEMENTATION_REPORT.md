# Part 11 (repo unit 11) — Recurring Work, Proof and Checklists

**Date:** 2026-12-03 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 2 of 10. **Builds on:** Part 10's task detail, upload adapter (DEC-132, still PROPOSED) and create sheet.

Every operation was read from the backend controller/service and is checked against `contracts/api/openapi.json`
(`tests/unit/part11/contract-part11.test.ts`, 41 tests). No OpenAPI ↔ backend path/verb drift was found.
Response schemas (`src/features/tasks/api/unit11Schemas.ts`) mirror the service code; they drop proof storage keys,
reminder error details and exact/target coordinates.

Carried forward from Part 10: no device file picker (DEC-132, fail-closed), no blob module for non-image previews
(MOB9-002), no native builds/devices (MOB3-001), browser preview launcher denied by macOS.

---

## 1. Contract matrix

Base `/api/v1`. T = `tasks.controller.ts`, CL = `checklists.controller.ts`, A = `approvals.controller.ts`.

| Method & path | Controller · DTO | Schema | Capability (backend check) | Mobile entry point | Offline | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| GET `/tasks/{taskId}/recurrence` | T getRecurrence | `MaybeRecurrenceSchema` (row or null) | task read | Details → Repeat | Online | Live + Unit |
| PUT `/tasks/{taskId}/recurrence` | T putRecurrence · UpsertTaskRecurrenceDto | `RecurrenceRuleSchema` | `tasks.schedule` (task.update + project edit) | Repeat → Save | Online only | Live (+ 400 on frequency 0) + Unit |
| PATCH `/tasks/{taskId}/recurrence` | T updateRecurrence · same DTO | `RecurrenceRuleSchema` | `tasks.schedule` | Repeat → Pause / Resume | Online only | Live |
| DELETE `/tasks/{taskId}/recurrence` | T deleteRecurrence | Ack | `tasks.schedule` | Repeat → Stop repeating (confirm) | Online only | Live |
| POST `/tasks/{taskId}/recurrence/next` | T generateNextOccurrence (**creates a task**, 201) | `CreatedOccurrenceSchema` | `tasks.schedule` | Repeat → Create next now (confirm) — never on read | Online only | Live (count 0 → 1) + Unit (single call site) |
| GET `/tasks/{taskId}/reminders` | T getTaskReminders → `{reminders, deliveryLogs}` | `RemindersWithLogsSchema` | task read | Details → Reminders | Online | Live |
| PUT `/tasks/{taskId}/reminders` | T putTaskReminders (inline body → updateTask) | Ack | `tasks.schedule` (task.update) | Reminders → Save / Turn off | Online only | Live (cap explained) |
| GET `/tasks/{taskId}/reminders/logs` | T getTaskReminderLogs (latest 50) | `ReminderLogsSchema` | task read | Reminders → Delivery log | Online | Live |
| GET `/tasks/{taskId}/completion-readiness` | T → engine.evaluateCompletionReadiness | `CompletionReadinessSchema` | task read (PERMISSIONS blocker if completion denied) | Complete → CompletionSheet | Online | Live + Unit |
| POST `/tasks/{taskId}/completion-proof` | T · SubmitTaskCompletionProofDto | `ProofWriteSchema` | `tasks.proof.submit` (task.update) | CompletionSheet → Submit proof | Online only | Live |
| GET `/tasks/{taskId}/completion-proofs` | T → engine.listCompletionProofs | `CompletionProofsSchema` | task read | ProofPanel history | Online | Live |
| POST `/tasks/{taskId}/completion-proofs/review` | T · ReviewTaskCompletionProofDto | `ProofWriteSchema` | `tasks.approve` (task.approve) | ProofPanel → Accept / Request changes / Reject (reason) | Online only | Live (worker 403, reject w/o reason 400, owner approve) |
| POST `/tasks/{taskId}/location/verify` | T · VerifyTaskLocationDto | `LocationVerificationSchema` | `tasks.location` (task.read) | LocationPanel → Verify | Online only | Live (PERMISSION_DENIED, FAILED) |
| POST `/tasks/{taskId}/location/exception` | T · `{reason}` | `LocationVerificationSchema` | `tasks.location` | LocationPanel → Request an exception | Online only | Live |
| POST `/tasks/{taskId}/location/exception/review` | T · ReviewLocationExceptionDto | `LocationVerificationSchema` | `tasks.approve` | LocationPanel → Approve / Reject exception | Online only | Live (worker 403, owner approve) |
| GET `/tasks/{taskId}/location/verifications` | T → engine.listLocationVerifications | `LocationVerificationsSchema` | task read | LocationPanel history | Online | Live (no coordinates kept) |
| POST `/tasks/{taskId}/approval-requests` | A createTaskApprovalRequest · CreateApprovalRequestDto (+ idempotencyKey) | `CreatedApprovalRequestSchema` | `tasks.requestApproval` (approval.submit) | CompletionSheet → Send for approval → Approvals tab | Online only | Live (201, appears in owner's inbox) |
| GET `/workspaces/{workspaceId}/task-templates` | T listTaskTemplates | `TaskTemplatesSchema` | `templates.read` (task.read) | Create sheet → Template; Templates screen | Online | Live |
| POST `/workspaces/{workspaceId}/task-templates` | T · CreateTaskTemplateDto | `TaskTemplateSchema` | `templates.create` (task.create) | Templates → New template | Online only | Live |
| PATCH `/task-templates/{templateId}` | T · UpdateTaskTemplateDto | `TaskTemplateSchema` | `templates.update` (task.update; personal = owner) | Templates → Rename / Turn on-off | Online only | Live |
| DELETE `/task-templates/{templateId}` | T deleteTaskTemplate | Ack | `templates.delete` (task.delete; personal = owner) | Templates → Delete (confirm) | Online only | Live |
| POST `/workspaces/{workspaceId}/task-templates/{templateId}/resolve` | T resolveTemplate · `{projectId}` | `ResolvedTemplateSchema` | `templates.read` | Create sheet: resolve → prefill → Create once | Online | Live (resolve, create with key twice = one task) |
| GET `/tasks/{taskId}/checklists[?includeArchived=true]` | CL getTaskChecklists | `ChecklistsFullSchema` | task read | Checklists section (Show archived) | Online (+ outbox replay read) | Live |
| PATCH `/tasks/{taskId}/checklists/reorder` | CL · `{orderedChecklistIds}` | Ack | `checklist.edit` | Checklist Up / Down | Online only | Live |
| PATCH `/checklists/{checklistId}` | CL · UpdateChecklistDto | Ack | `checklist.edit` | Rename | Online only | Live |
| DELETE `/checklists/{checklistId}` | CL deleteChecklist | Ack | `checklist.edit` (+ configure for required items) | Delete (confirm) | Online only | Unit |
| POST `/checklists/{checklistId}/duplicate` | CL duplicateChecklist | Ack | `checklist.edit` | Duplicate | Online only | Live |
| PATCH `/checklists/{checklistId}/items/reorder` | CL · `{orderedItemIds}` (full list) | Ack | `checklist.edit` | Item Up / Down | **Queued** (same membership only) | Live + Unit |
| PATCH `/checklist-items/{itemId}` | CL · UpdateChecklistItemDto | Ack | edit: `checklist.edit`; isCompleted: `checklist.toggle`; required/proof: `checklist.configure` | Tick; Item → Edit | Tick **queued**; edit online | Live + Unit |
| DELETE `/checklist-items/{itemId}` | CL deleteItem | Ack | `checklist.edit` | Item → Delete (confirm) | Online only | Unit |
| POST `/checklist-items/{itemId}/duplicate` · `/archive` · `/restore` | CL | Ack | `checklist.edit` | Item → Duplicate / Archive / Restore | Online only | Live |
| POST `/checklist-items/{itemId}/submit-proof` | CL · SubmitChecklistProofDto | `{id?}` | `checklist.toggle` (complete / submit_proof) | Item → Submit proof / Submit for review | Online only | Live |
| POST `/checklist-items/{itemId}/review` | CL · ReviewChecklistItemDto | Ack | `checklist.review` | Item → Approve / Request changes (reason) | Online only | Live (400 without reason, approve) |
| GET `/checklist-items/{itemId}/submissions` | CL getItemSubmissions | `ChecklistSubmissionsSchema` | task read | Item → Submissions | Online | Live |
| GET `/workspaces/{workspaceId}/checklists/review-queue` | CL listReviewQueue (≤150) | `ReviewQueueSchema` | `checklist.reviewQueue` (task.read + a review key) | Tasks home → Reviews | Online | Live |

## 2. What the person sees

| Where | Behaviour |
| --- | --- |
| Task → **Complete** | Opens **CompletionSheet**: reads readiness fresh, lists the server's blockers in order with their action (proof, location, approval request, open approval); "Complete task" appears only when `canComplete`; after every action readiness is re-read. Tasks with proof/location rules also get **Completion requirements** (reviewers use it to act on evidence). |
| ProofPanel | Requirement in plain words ("Add a photo or a note (at least 1 file)"), note, link, the task's own files as proof (works without a picker), upload a new file when a picker exists; local checks mirror the server; history with statuses (waiting for review ≠ accepted); reviewer Accept / Request changes / Reject (reason). |
| LocationPanel | Explanation first; Verify takes one reading only on tap (adapter, DEC-136), shows status, accuracy and distance; denied / unsupported / inaccurate → exception request with reason; reviewer approves / rejects a pending exception; history. |
| Details → **Repeat** | Plain summary, the server's next date, occurrences so far; edit form limited to DTO fields; edit scope for occurrences; Pause/Resume; **Create next now** (confirmed); Stop repeating (confirmed). |
| Details → **Reminders** | Presets the server honours (at due time / before); Save re-reads and explains differences (cap, defaults, no due date, nobody assigned); Turn off; delivery log. |
| Checklists | Rename, Up/Down (lists and items), Duplicate, Delete, Show archived, item Edit / Duplicate / Archive / Restore / Delete, proof, submissions, review, offline tick/reorder notices. |
| Tasks home | **Reviews** (checklist review queue, filter Waiting / Proof needed / Changes asked / Approved / All) and **Templates** (manage). |
| Create sheet | **Template** row → server resolve → editable prefill (title, description, priority, project, assignees) + summary (checklists, subtasks, proof, approval) + server warnings → one create with `templateId` and the same idempotency key on retry. |

Deep link added: `atmp://checklists/review` (and the `https://app.atmp.io/workspaces/{w}/checklists/review` form).

## 3. Capabilities

`tasks.schedule` (task.update), `tasks.proof.submit` (task.update), `tasks.approve` (task.approve), `tasks.location` (task.read),
`tasks.requestApproval` (approval.submit), `templates.read|create|update|delete` (task.read|create|update|delete),
`checklist.review` (any of checklist.review / manage / configure, task.approve), `checklist.configure` (any of checklist.configure / manage,
task_settings.checklists.manage, approval.manage), `checklist.reviewQueue` (task.read + a review key). Part 4's `checklist.toggle` and
`checklist.edit` are reused. Every write still handles a 403 after the control was shown.

## 4. Offline matrix

| Action | Offline |
| --- | --- |
| Tick / untick a checklist item | **Queued** (`checklist.toggle`, latest per item). Replay re-reads the list: already in that state → done; removed/archived → failed; now needs proof/review → conflict; else PATCH. |
| Reorder checklist items | **Queued** (`checklist.reorder`, latest per checklist, full active list). Replay only if the active items are exactly the same set; otherwise conflict and the canonical list is shown. |
| Proof, review, location, exceptions, recurrence, reminders, templates, approval request, checklist edits | Online only (UI says so). |

## 5. Server facts found while building (evidence in live runs)

- Recurrence exposes one `nextOccurrenceAt`; no preview of further dates (MOB11-001). `recurrence/next` creates a task (count 0 → 1).
- Custom reminders: only `AT_DUE_DATE` / `BEFORE_DUE_DATE` are honoured, capped by the workspace maximum (live: kept 2 of 3), sent only to assignees / assigned departments, and the PUT body is not validated (an offset of 99,999 was accepted) (MOB11-003).
- Checklist review states are `PENDING` (proof not yet submitted) and `SUBMITTED_FOR_REVIEW`; the first build treated them alike and the live run caught it.
- Task-proof and location-exception review are not blocked for the submitter if they hold `task.approve` (MOB11-002); in the live run the worker lacked it (403).

## 6. Checks (from `mobile-frontend/`, after the final code edit)

| Check | Result |
| --- | --- |
| `npm run typecheck` | 0 errors in `src/`; 7 pre-existing in `tests/unit/part8/*`, `tests/unit/tasks/idempotency.test.ts` (unchanged). |
| `npm run lint` | 0 errors in `src/` and all new tests; 16 pre-existing in `tests/unit/tasks/schemas.test.ts` (unchanged). |
| `npm test` | 36 suites passed, 4 skipped (live suites without credentials); **577 passed**, 26 skipped. Unit 11: 3 suites, **75 tests** (contract 41, schedule-completion 23, checklists-offline 11). |
| API / permission drift | OK / OK (230 keys) |
| Release JS bundles | iOS **3,111,476 B**, Android **3,120,001 B**, exit 0 |
| Native binaries / devices / browser preview | Not run (MOB3-001; preview launcher denied folder access) |
| Live `tests/integration/live-part11.test.ts` | **8/8** on isolated DB `task_management_mobile11_test` (API :4310, `INTELLIX_API_URL=http://127.0.0.1:9`), two fresh fictitious numbers: owner/reviewer and a worker who joined by invitation (worker has `task.update`, not `task.approve`). |

Live journey covered: recurrence round trip + pause/resume + explicit next + delete; reminders with cap explanation and logs;
template create → resolve → create once → rename → delete; checklist rename / reorder (items and lists) / archive / restore /
duplicate / tick; **proof-required task: worker blocked → proof → worker self-review 403 → reject w/o reason 400 → owner
approve → readiness `canComplete` → worker completes 200**; checklist proof → review queue → change request without reason 400
→ approve → submission APPROVED; **denied and unsupported location → exception → pending shown as pending → worker review 403
→ owner approves → readiness locationVerified**; approval request 201 and visible in the owner's inbox.

Not exercised live: a real GPS reading (no adapter), a device file upload as proof (no picker), approver decision on the created
approval (Part 8 covers decisions).

## 7. Blockers and prerequisites

MOB11-001…007 in `.ai/KNOWN_ISSUES.md` §30. Prerequisites: approve a geolocation module (DEC-136) and a document picker
(DEC-132); native projects/toolchain (MOB3-001); macOS folder access for the preview launcher.
