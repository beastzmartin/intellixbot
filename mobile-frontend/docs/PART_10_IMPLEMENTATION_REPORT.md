# Part 10 (repo unit 10) — Task Editing, Pickers, Assignees & Collaboration

**Date:** 2026-12-03 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 1 of 10 in the Parts 10–24 plan. **Closes:** MOB4-002, MOB4-003, MOB4-004, MOB9-004 (evidence in §7).

Every operation below was read from the backend controller and service and checked against
`contracts/api/openapi.json` (`tests/unit/part10/contract-part10.test.ts`, 52 tests). No OpenAPI ↔ backend
path or verb drift was found for this unit. The contract declares no response bodies for these operations, so
the runtime schemas (`src/features/tasks/api/collabSchemas.ts`) mirror the service code named in each row.
Where the backend has no support, the app does not offer the feature and says so on screen.

---

## 1. Contract matrix (one row per method + path)

Base path for all rows: `/api/v1` (sent by the transport; `apiPaths` are relative). Controllers:
`tasks.controller.ts` (T), `task-relations.controller.ts` (R), `labels.controller.ts` (L),
`task-statuses.controller.ts` (S), `task-lists.controller.ts` (TL), `projects.controller.ts` (P),
`integrations/files.controller.ts` (F). "Live" = exercised in `tests/integration/live-part10.test.ts` on the
isolated database; "Unit" = binding + schema + behaviour unit tests.

| Method & path | Controller · DTO | Response schema | Capability (backend check) · scope | Mobile entry point | Offline | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| GET `/workspaces/{workspaceId}/tasks/create-context[?projectId]` | T getCreateContext · query | `PickerContextSchema` | `tasks.create` (task.read/create) · workspace in path | All pickers (create, edit, workload, bulk, mentions, watchers) | Online read (picker cache 60 s) | Live + Unit |
| GET `/workspaces/{workspaceId}/task-statuses` | S listStatuses | `StatusListSchema` | workspace.read · path | Bound (status picker uses create-context `statuses`); read-only in this unit | Online | Live + Unit |
| GET `/workspaces/{workspaceId}/labels` | L listLabels (plain array) | `LabelListSchema` | workspace.read · path | Label manager sheet | Online | Unit |
| POST `/workspaces/{workspaceId}/labels` | L createLabel · CreateLabelDto | `CreatedNamedSchema` | `labels.create` (label.create) | Label picker "Create label" | Online only | Unit |
| PATCH `/labels/{labelId}` | L updateLabel · UpdateLabelDto | Ack | `labels.manage` (workspace.update) | Task detail → Labels → Manage → Rename | Online only | Unit |
| DELETE `/labels/{labelId}` | L deleteLabel | Ack | `labels.manage` (workspace.update) | Label manager → Delete (confirm) | Online only | Unit |
| PUT `/tasks/{taskId}/labels` | L setTaskLabels · `{labelIds}` | Ack | `labels.attach` (task.update) | Edit sheet labels step | Online only | Unit |
| DELETE `/tasks/{taskId}/labels/{labelId}` | L detachLabel | Ack | `labels.attach` (task.update) | Task detail label chip "Remove" | Online only | Unit |
| POST `/workspaces/{workspaceId}/projects` | P createProject · `{name}` | `CreatedNamedSchema` | `projects.create` (project.create) | Project picker "Create project" | Online only | Unit |
| GET `/projects/{projectId}/task-lists` | TL listTaskLists | `TaskListListSchema` | task_list.read | Bound; lists come from create-context `selectedProjectContext.taskLists` | Online | Unit |
| POST `/projects/{projectId}/task-lists` | TL createTaskList · `{name}` | `CreatedNamedSchema` | `taskLists.create` (task_list.create) | List picker "Create list" | Online only | Unit |
| PATCH `/tasks/{taskId}` | T updateTask · UpdateTaskDto + `expectedVersion` | `TaskIdentitySchema` | `tasks.update` (task.update + project edit) | EditTaskSheet fields step | **Queued** (simple fields, same `expectedVersion`) | Live (incl. 409) + Unit |
| POST `/tasks/{taskId}/assignees` | T assignUsers · AssignTaskDto `{userIds}` | `AssignmentRowsSchema` | `tasks.assign` (task.assign) | Edit sheet, Workload → Reassign | Online only | Live + Unit |
| DELETE `/tasks/{taskId}/assignees/{userId}` | T removeAssignee | Ack | `tasks.assign` (task.assign) | Edit sheet, Workload → Reassign | Online only | Live + Unit |
| POST `/tasks/{taskId}/move` | T moveTask · MoveTaskDto (`assigneeConflictResolution: ABORT`) | `TaskIdOnlySchema` | `tasks.move` (task.move + project access) | Edit sheet project/list change | Online only | Unit |
| POST `/tasks/{taskId}/reorder` | T reorderTask · `{sortOrder}` | `TaskIdOnlySchema` | `tasks.structure` (task.update + project edit) | Subtasks → Up / Down (accessible alternative to drag) | Online only | Unit |
| POST `/tasks/{taskId}/reparent` | T reparentTask · `{newParentTaskId}` | `TaskIdOnlySchema` | `tasks.structure` | Detail → Move under another task / Make top-level; Subtasks → Detach | Online only | Live + Unit |
| POST `/tasks/{taskId}/duplicate` | T duplicateTask · DuplicateTaskDto | `TaskIdOnlySchema` | `tasks.duplicate` (task.create) | Detail → Duplicate | Online only | Live + Unit |
| POST `/projects/{projectId}/tasks` | T createProjectTask · CreateTaskDto + idempotencyKey | `TaskIdOnlySchema` | `tasks.create` | CreateTaskSheet with `parent={kind:'project'}` (first caller arrives with Part 12 project screens) | Online only | Unit |
| POST `/task-lists/{taskListId}/tasks` | T createTask · CreateTaskDto + idempotencyKey | `TaskIdOnlySchema` | `tasks.create` | Inbox → Capture | Online only | Unit |
| POST `/tasks/bulk` | T bulkOperations · BulkTaskOperationDto | `BulkResultSchema` | `tasks.bulk` (task.update) + each action's own capability | Multi-select bar (My Tasks, Inbox, Archive) | Online only | Live (+ refused bulk) + Unit fixtures |
| POST `/tasks/bulk-move-project` | T bulkMoveTasksToProject | `BulkMoveResultSchema` | `tasks.bulkMove` (task.update + task.create) | Multi-select → Move | Online only | Unit fixtures |
| POST `/tasks/query` | T queryTasks · TaskQueryDto (`workspaceId` always sent) | `TaskQueryResponseSchema` | `tasks.read` | Inbox list, reparent candidates | Online | Live (indirect) + Unit |
| GET `/tasks/{taskId}/watchers` | R listWatchers | `WatchersSchema` | `tasks.discuss.read` (task.read) | Detail → Watchers panel | Online | Live + Unit |
| POST `/tasks/{taskId}/watchers` | R addWatcher · `{}` self / `{userId}` other | Ack | self: task.read · other: `tasks.watchers.manage` | Watch button | Online only | Live |
| PUT `/tasks/{taskId}/watchers` | R setWatchers · `{userIds}` | `WatchersSchema` | `tasks.watchers.manage` (task.update) | Watchers → Manage (member picker) | Online only | Unit |
| DELETE `/tasks/{taskId}/watchers` | R removeWatcher (self) | Ack | task.read | Stop watching | Online only | Live |
| DELETE `/tasks/{taskId}/watchers/{targetUserId}` | R removeWatcher (other) | Ack | `tasks.watchers.manage` | Watchers row "Remove" | Online only | Unit |
| GET `/tasks/{taskId}/comments` | T getTaskComments (unpaged, oldest first) | `TaskCommentsSchema` | `tasks.discuss.read` (task.read + project view) | Comments tab (local paging, 20) | Online read | Live + Unit |
| POST `/tasks/{taskId}/comments` | T createTaskComment · `{content, parentCommentId?}` (mentions `@<uuid>`) | `CreatedCommentSchema` | `tasks.comment` (task.update + project edit) | Comments composer | **Queued** (duplicate check before replay) | Live + Unit |
| POST `/tasks/{taskId}/comments/{commentId}/reactions` | T toggleCommentReaction · `{emoji}` | `ReactionToggleSchema` | task.read | Reaction buttons | Online only | Live + Unit |
| DELETE `/comments/{commentId}` | T deleteTaskComment | Ack | `tasks.comment` (task.update) | Comment "Delete" (confirm) | Online only | Live |
| GET `/tasks/{taskId}/attachments` | T getTaskAttachments | `TaskAttachmentsSchema` | task.read | Files tab | Online read | Live + Unit |
| POST `/tasks/{taskId}/attachments/upload` | T uploadTaskAttachmentFile (multipart `file`, 25 MB) | `TaskAttachmentSchema` | `tasks.attach` (task.update) | Files → Upload from device | Online only; Cancel aborts | Live (+ empty file 400) + Unit |
| POST `/tasks/{taskId}/attachments` | T createTaskAttachment (link existing asset) | `TaskAttachmentSchema` | `tasks.attach` | Files → Link a stored file | Online only | Live |
| GET `/attachments/{attachmentId}/download[?inline=1]` | T downloadTaskAttachment | binary, type checked | task.read + project view | Files → Open (image / small text preview) | Online only | Live + Unit |
| DELETE `/attachments/{attachmentId}` | T deleteTaskAttachment | Ack | `tasks.attach` | Files → Remove (confirm) | Online only | Live |
| POST `/workspaces/{workspaceId}/files/upload` | F uploadWorkspaceFile (multipart, 50 MB) | `UploadedAssetSchema` | `files.workspace` (workspace.read) | Bound for the stored-file flow (live-tested) | Online only | Live |
| GET `/files/assets/{assetId}?workspaceId=` | F getAssetMetadata | `FileAssetSchema` | `files.workspace` · workspace isolation by query | Link a stored file → Find | Online | Live (other workspace refused) |
| GET `/files/assets/{assetId}/presigned-url` | F getPresignedDownloadUrl | `PresignedUrlSchema` | `files.workspace` | Bound; not shown in UI (no native viewer, MOB10-005) | Online | Live |
| GET `/files/assets/{assetId}/download` | F downloadAsset | binary | `files.workspace` | Path registered only (contract test) | Online | Unit |
| DELETE `/files/assets/{assetId}?workspaceId=` | F deleteAsset | Ack | own file, or workspace.update | Bound (cleanup) | Online only | Live |
| GET `/tasks/{taskId}/activity` | T getTaskActivity (unpaged, newest first) | `TaskActivityListSchema` | task.read | Activity tab (local paging, 30) | Online read | Live + Unit |
| POST `/tasks/{predecessorTaskId}/dependencies` | R addDependency · `{successorTaskId, dependencyType?, lagMinutes?}` | identity | `dependencies.manage` | Part 4 binding corrected (body field) | Online only | Unit |
| PATCH `/dependencies/{dependencyId}` | R updateDependency · `{dependencyType?, lagMinutes?}` | Ack | `dependencies.manage` | Dependencies → "Lag Nm" edit | Online only | Unit |
| DELETE `/dependencies/{dependencyId}` | R removeDependency | Ack | `dependencies.manage` | Dependencies → Remove (Part 4 path fixed) | Online only | Unit |
| DELETE `/relationships/{relationshipId}` | R removeRelationship | Ack | `relations.manage` (task.update) | Relations → Remove (Part 4 path fixed) | Online only | Unit |
| PATCH `/checklist-items/{itemId}` | checklists controller · `{isCompleted}` | Ack | Part 4 capability | Part 4 checklist toggle (path fixed) | Online only | Unit |

One binding per operation (`contract-part10.test.ts` "binds each operation once"). Part 4 helpers
`fetchWorkspaceLabels`, `removeRelationship` and `removeDependency` are re-exports of the unit 10 bindings.

## 2. Part 4 bindings corrected

| Was (Part 4) | Backend reality | Effect before the fix |
| --- | --- | --- |
| POST `/workspaces/{id}/tasks/query` | POST `/tasks/query` with `workspaceId` in the body | Inbox (and any query) answered 404 |
| GET inbox tasks via the same wrong route | POST `/tasks/query {taskListId}` | Inbox could never list tasks; `InboxView` hard-coded an empty list |
| PATCH `/checklists/{cid}/items/{iid}` | PATCH `/checklist-items/{iid}` | Checklist toggle failed |
| DELETE `/task-relationships/{id}`, `/task-dependencies/{id}` | DELETE `/relationships/{id}`, `/dependencies/{id}` | Remove failed |
| POST `/tasks/{id}/dependencies` with `predecessorTaskId` in body | path task is the predecessor; body has no such field | whitelist validator rejected it |
| Labels schema `{labels: []}` | plain array | every label read failed to parse |
| `apiPaths.workspaceProjects` declared twice | — | type error |

## 3. Screens and navigation

No new routes or tabs; everything is progressive disclosure inside existing screens.

| Where | What changed |
| --- | --- |
| Tasks home | "New" opens `CreateTaskSheet` (it existed but was never mounted, so the app had no create entry point). View row now scrolls horizontally (it overflowed a phone width). |
| `CreateTaskSheet` | Shared pickers: status, priority, project, list (cleared when the project changes), assignees (`tasks.assign`), labels (`labels.attach`) with inline label / project / list creation behind the real grants. Creates inside a list or project when opened with `parent`. UUID v4 key per sheet opening, reused on retry. |
| Task detail | Header **Edit**; tabs **Details / Comments / Files / Activity** (`Segmented`); assignees and list in the meta card; label chips with Remove; Manage labels; Watchers panel; Duplicate; Move under another task; Make top-level; "also viewing" presence; per-route workspace check. |
| `EditTaskSheet` | Dirty-field patch, move, assignees, labels (see §5); conflict panel with **Use latest** / **Reapply my changes**; inline field errors; offline save of simple fields; discard confirmation. |
| Comments tab | Local paging, `@` mention suggestions from the member picker, reactions (44 pt buttons with spoken state), delete with confirmation, typing indicator, queued comments shown as "Waiting to send" with Discard on failure. Threads: reply count shown, replies are read on the web (MOB10-003). |
| Files tab | Upload from device (fails closed without a picker), Cancel, Retry, Link a stored file by id (works without a picker), Open (image / small text), Remove. |
| Activity tab | Readable timeline, 30 at a time. |
| Subtasks / Dependencies | Up / Down / Detach buttons; dependency lag edit. |
| My Tasks, Inbox, Archive | **Select** button (or long press) → checkboxes → bulk bar. Inbox now lists real tasks (paged) and has **Capture**. Trash has no bulk action (the contract has no bulk restore). |
| Workload member | **Reassign** per task (`tasks.assign`) → `AssigneeSheet` (same assignee flow as the edit sheet) → re-reads task and workload. |

Deep links: `atmp://tasks/{id}/comments|files|activity` and `https://app.atmp.io/workspaces/{w}/tasks/{id}/…` open that tab;
unknown task sub-routes are refused. Existing auth / biometric / phone gates and the scope check still apply.

## 4. Capability mapping (`src/access/capabilities.ts`)

| Capability | Keys | Backend check |
| --- | --- | --- |
| `tasks.assign` | task.assign | assignUsers / removeAssignee |
| `tasks.move` | task.move | moveTask |
| `tasks.bulkMove` | task.update + task.create | bulkMoveTasksToProject |
| `tasks.duplicate` | task.create | duplicateTask |
| `tasks.structure` | task.update | reorderTask / reparentTask |
| `tasks.bulk` | task.update | bulkOperations (+ per-action capability in the UI) |
| `tasks.discuss.read` | task.read | comments, reactions, activity, attachments read, self-watch |
| `tasks.comment` | task.update | createTaskComment / deleteTaskComment |
| `tasks.attach` | task.update | create/upload/delete attachment |
| `tasks.watchers.manage` | task.update | setWatchers / add or remove another person |
| `labels.manage` | workspace.update | updateLabel / deleteLabel |
| `projects.create` | project.create | createProject |
| `taskLists.create` | task_list.create | createTaskList |
| `files.workspace` | workspace.read | files controller read / upload |

The catalog also has `comment.*` and `attachment.*` keys, but no backend code asserts them (MOB10-002), so they are not used.
Every control is hidden when denied, and every write still handles a 403 after the control was shown.

## 5. Editing rules

- **Dirty-field patch** (`editor/editDiff.ts`): only changed fields; an emptied field is sent as `null` (description `''`, priority `NONE`); the due-date group travels together; untouched fields are never sent.
- **Order and partial failure** (`editor/editSave.ts`): PATCH (with `expectedVersion`) → move → assignees (one POST for additions, one DELETE per removal) → labels (PUT). A failed step rolls back only its own optimistic change; the sheet re-reads the task and keeps the person's values for the failed parts.
- **Stale version**: 409 stops the sequence; the sheet keeps the draft, shows the fresh record (fields changed by others, by the person, and by both), and offers *Use latest* or *Reapply my changes* (nothing is sent until Save). The error filter does not forward `currentVersion` (MOB10-006), so the sheet always re-reads.
- **Creates**: one UUID v4 per sheet opening, reused on retry; the server deduplicates (live: same key twice → same task).

## 6. Offline matrix

| Action | Offline behaviour |
| --- | --- |
| Read detail / comments / files / activity / watchers | Last answer while the session cache holds it (60 s); otherwise the offline state with Retry. Detail shows the offline notice. |
| Edit title, description, priority, status, dates, estimate | **Queued** (`task.patch`, same `expectedVersion`); replay applies only if the server still has that version, treats an already-applied change as done, else reports a conflict. Queued edits of the same version merge. |
| Post a comment | **Queued** (`task.comment`); replay first reads the comments and skips posting if the person's identical comment already arrived (lost-response case). A network failure while online also queues it. |
| Move, assignees, labels, duplicate, reorder, reparent, watchers, reactions, delete, uploads, links, bulk | Online only; the UI says so and disables the action. |

The outbox allowlist is enforced in `outboxQueue.enqueueTaskPatch` (`QUEUEABLE_PATCH_FIELDS`); other fields throw `OUTBOX_FIELD_NOT_QUEUEABLE`. Items are keyed by account + workspace + organization and wiped with the account as before.

## 7. Realtime

The task screen joins `task:{taskId}` (server-authorised) and sends `viewing:start/stop`; the composer sends `typing:start/stop` (`realtimeClient.sendPresence`, allowlisted names only). Events are hints that invalidate REST reads (`collab/taskRealtime.ts`), validated by name, workspace and task id:

| Event | Emitter | Refreshes |
| --- | --- | --- |
| `comment.created` | tasks.service emitTaskEvent (resource task) | comments, activity |
| `comment.reaction.added` | toggleCommentReaction (resource comment, `data.taskId`) | comments |
| `comment.typing.changed` | gateway typing:start/stop `{taskId, typingUsers}` | typing line |
| `task.updated`, `task.assignee.added/removed`, `task.assignees.updated`, `task.labels.updated`, `task.moved`, `task.reparented`, `task.completed/reopened/archived/deleted` | emitTaskEvent | detail, activity (+ watchers for assignee events) |
| `task.attachment.added` | emitTaskEvent | files, activity |
| `task.viewers.changed` | gateway viewing:start/stop `{taskId, viewers}` | "also viewing" line |

Lists showing the task (My Tasks, workload) are invalidated and re-read on next focus. Picker reads for an earlier
project or workspace are dropped (`useScopedQuery` token + scope abort; live hook test in `pickers-realtime-offline.test.ts`).

## 8. Bulk outcomes

`collab/bulkOutcome.ts` + `bulkRunner.ts`: `errors[]` names failures; a `count` lower than "requested − errors"
(archive fast path) or a 5xx / lost connection makes the rest **unknown**; a 4xx fails every task (validated before
anything runs). Unknown tasks are re-read one by one (`GET /tasks/{id}`, ≤ 50) and settled from their real state;
anything still unreadable stays "not confirmed". Failures and unconfirmed tasks stay selected; **Retry** covers only
confirmed failures. Selection is capped at 200.

## 9. Files

Client checks mirror the server (25 MB task / 50 MB workspace, blocked extensions, non-empty, sane MIME). Uploads use
React Native multipart from the file uri (bytes never enter JS), a 180 s timeout and the person's Cancel. Preview never
writes to disk: images through `<Image>` with the auth header, text ≤ 256 KB in memory, and the response type must equal
the attachment's recorded type; attachment paths are built from a validated id, never a server URL. Other types need the
PROPOSED blob module (MOB9-002). Device picking needs a PROPOSED document picker (DEC-132): the adapter
`infrastructure/files/filePicker.ts` fails closed with `FILE_PICKER_UNAVAILABLE`; linking a stored file works without it.

## 10. Checks run (from `mobile-frontend/`, after the final code edit)

| Check | Result |
| --- | --- |
| `npm run typecheck` | **0 errors in `src/`** (was 23 at the start, incl. a duplicate `apiPaths` key and `fontFamilies.mono` refs); 7 pre-existing errors remain in `tests/unit/part8/{ai,approvals,infrastructure}.test.ts` and `tests/unit/tasks/idempotency.test.ts` (fixture typing, untouched). |
| `npm run lint` | **0 errors in `src/` and in every new/changed test**; 16 pre-existing errors remain in `tests/unit/tasks/schemas.test.ts` (committed in 2370dc9, untouched). |
| `npm test` | 33 suites passed, 3 skipped (live suites without credentials); **502 passed**, 18 skipped. Unit 10: 5 suites, **132 tests** (`contract-part10` 52, `editing` 24, `collaboration` 17, `bulk` 14, `pickers-realtime-offline` 25). Part 4 `scopedApi.test.ts` updated to the corrected relationship/dependency paths. |
| `npm run check:api-drift` | OK |
| `npm run check:permissions-drift` | OK (230 keys) |
| Release JS bundles | iOS **3,001,196 B**, Android **3,009,718 B** (`react-native bundle --dev false --minify true`), exit 0 |
| Native binaries | **Not built** — no `ios/`/`android/` projects, no Xcode/SDK (MOB3-001) |
| Live API `tests/integration/live-part10.test.ts` | **9/9** (three runs, a fresh fictitious number each) on isolated DB `task_management_mobile10_test`, API :4310, `INTELLIX_API_URL=http://127.0.0.1:9`; launcher refuses any non-`_test` database. Covers pickers, create (idempotent), edit + 409, assign + workload + reassign, comment + mention + reaction + delete, multipart upload + typed preview + empty-file refusal + remove, link a stored file + presigned URL + cross-workspace refusal, watchers, activity, duplicate, reparent, bulk complete, refused bulk. |
| Browser preview / devices | Not run: the preview launcher is still denied folder access by macOS (same as MOB9-005); no native toolchain. |

Partial and ambiguous bulk results and the denied-after-shown path are covered with contract-shaped fixtures
(`bulk.test.ts`, `editing.test.ts`) because the live backend cannot be made to answer 5xx mid-batch.

## 11. Closure evidence

| Issue | Evidence |
| --- | --- |
| **MOB4-002** EditTaskSheet | `editor/EditTaskSheet.tsx` + `editSave.ts`; `editing.test.ts` (24); live "create → edit … 409". |
| **MOB4-003** Pickers | `pickers/OptionPickerSheet.tsx`, `TaskPickerFields.tsx` used by create, edit, workload, bulk, mentions, watchers; late-answer hook tests; live create-context. |
| **MOB4-004** Bulk | `views/BulkSelection.tsx` in My Tasks / Inbox / Archive; `bulk.test.ts` (14); live bulk complete + refused bulk. |
| **MOB9-004** Reassign from workload | `WorkloadMemberScreen` → `AssigneeSheet` (same `saveTaskEdit` assignee step); live "assign → visible in workload → reassign". |

## 12. Blockers and follow-ups

MOB10-001…008 in `.ai/KNOWN_ISSUES.md` §29. Prerequisites for what is not verified: native projects + toolchain
(MOB3-001), approval of a document picker (DEC-132) and of `react-native-blob-util` (MOB9-002), macOS folder access for
the preview launcher, and a cloud storage provider on a QA environment for linked-asset downloads.
