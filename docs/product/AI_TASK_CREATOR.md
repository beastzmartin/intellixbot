# Intellix AI Task Creator

Turns typed or spoken instructions into complete, editable task drafts, and creates them only after the person
confirms. Built on the [Intellix AI Engine](AI_ENGINE.md). Backend in `backend/src/modules/tasks/ai/`, web in
`web-frontend/src/components/tasks/ai/`.

Status (2026-12-03): built and verified against a local OpenRouter stand-in (backend unit and PostgreSQL E2E
tests, web unit tests, browser check). Not yet run against the real OpenRouter service (AI-001).

## 1. Where people find it

| Entry point | What opens |
| :--- | :--- |
| Tasks page, **Create with AI** next to New task | The AI creator for the current workspace |
| Add Task modal (every "New task" / "+ Add task", including the header's global quick-create), **Create with AI** | The AI creator, pre-filled with the title and description typed so far and the modal's project and department; when tasks are created the empty modal closes too |
| Command palette (Ctrl/Cmd + K), **Create tasks with AI** | The AI creator |

## 2. The flow

1. **Say what needs doing.** Type, or record a voice note (live waveform, timer, pause/resume, playback, discard,
   record again, 15-minute limit) or upload audio (MP3, M4A, WAV, WebM, OGG, FLAC, AAC up to 25 MB). Pick the
   spoken language (detect, English, Hindi, Hinglish) and press **Transcribe**; the transcript is added to the
   instruction box, where it can be edited. Optional: a project, and the language to write the tasks in.
2. **Draft.** The AI returns up to 10 tasks. Names it could not match to the workspace are listed, never invented.
3. **Review.** Each draft is a card with a one-line summary (assignees, deadline with the default time shown,
   priority, project, repeat, dependencies) and a count of things to fix or check. Expanding a card edits every
   field: title and description (AI: Improve, Expand, Shorten, Fix grammar, Translate, each with Undo), objectives,
   deliverables, acceptance criteria, assignees (real members only), project, department, priority, type, start,
   deadline and time, estimate, repeat (daily, weekdays, weekly on chosen days, monthly, yearly; until a date or a
   number of times), checklist (**Generate checklist**), subtasks with assignee, date and priority (**Generate
   subtasks**), tags (existing, or new ones where the person may create tags), "waits for" other drafts, and the
   workspace's custom fields. **Regenerate** rewrites only the chosen parts, with an optional note. Drafts can be
   left out, deleted or added by hand.
4. **Review N tasks** sends the drafts to the server for a full check; problems are marked on the fields.
5. **Confirm.** A summary lists what will be created and notes approvals.
6. **Create.** Tasks are created in dependency order. Partial failures are listed with **Try again** (same
   idempotency key, so nothing is created twice) and **Edit and retry**.

Closing with unsaved drafts asks for confirmation inside the panel. The panel is responsive down to 375 px and
follows light and dark themes.

## 3. Never inventing workspace entities

- The server builds a catalogue from the same create context the Add Task modal uses
  (`TaskUnifiedService.getCreateContext`): active members, projects the person may add tasks to, departments,
  tags, and custom fields that can be filled from text (text, number, yes/no, single and multi select, date).
- The model sees only short keys (`M1`, `P1`, `D1`, `L1`, `F1`) and the JSON Schema it must fill restricts those
  fields to exactly those keys. Members the person may not assign are not offered; new tags only appear when the
  person may create labels.
- Every answer is resolved again on the server: unknown keys are dropped, invalid dates removed, custom field values
  checked with the same rules as the task service, dependency loops broken, past deadlines flagged.
- Drafts that come back from the browser are checked again (`/drafts/validate` and `/create`): every id must still be
  in the person's catalogue, project tasks may only be assigned to people eligible in that project, required custom
  fields must be filled, a repeating task needs a deadline. Errors block creation; warnings do not.

## 4. Dates and times

Today and relative dates ("kal", "next Friday") are resolved in the workspace time zone. A deadline without a time
uses the workspace default due time (shown as "19:00 (default)"); a stated time is kept exactly. Creation passes the
date or local date-time and the workspace time zone to the normal deadline service.

## 5. Creation

Each confirmed draft is created through `TaskUnifiedService.createUnifiedTasks`, so approvals (matching approval
rules), notifications, reminders, workload checks, idempotency and task audit entries behave as for manual tasks.
The description is written as Markdown with Objectives, Deliverables and Acceptance criteria sections; the checklist
becomes a "Checklist"; dependencies become "blocked by" links to tasks created earlier in the batch. Each created
task also gets a workspace audit entry `TASK_CREATED_WITH_AI` with the AI request id.

## 6. API (`/api/v1/workspaces/:workspaceId/tasks/ai`)

| Method & path | Purpose |
| :--- | :--- |
| `GET context` | AI availability and reason, time zone, today, default due time, limits, and the members, projects, departments, tags and custom fields a draft may use |
| `POST transcribe/upload` (multipart `file`, `language`) · `POST transcribe` (`audioBase64`) | Voice note → transcript (feature `tasks.ai_voice`; member and project names are sent as vocabulary hints) |
| `POST drafts` | `{ instruction, projectId?, departmentId?, maxTasks?, outputLanguage? }` → `{ drafts, warnings, meta }` (feature `tasks.ai_draft`) |
| `POST drafts/regenerate` | `{ instruction, draft, sections[], feedback? }` → the draft with only those sections replaced |
| `POST drafts/validate` | `{ drafts }` → drafts with server warnings and `ready` |
| `POST assist` | `improve`, `expand`, `shorten`, `fix_grammar`, `translate` on text; `checklist`, `subtasks` suggestions (feature `tasks.ai_assist`) |
| `POST create` | `{ drafts, idempotencyKey, aiRequestId? }` → `{ created, failed, createdCount }` |

Permissions: `task.create` (and `task.assign` for assigning others) plus the AI Engine's `ai.use`. Every AI call is
metered, budgeted and logged by the engine.

## 7. Tests

- `backend/test/unit/ai-task-drafting.spec.ts` (11): schema restricted to catalogue keys, self-only assignment,
  empty workspaces, catalogue text, resolution and warnings, dependency loops and creation order, description,
  selective merge, recurrence mapping.
- `backend/test/e2e/ai-task-creator.e2e-spec.ts` (11, PostgreSQL): context, Hinglish multi-task drafting with real
  records, selective regeneration, all AI actions, server re-checks, recurrence rule, creation with assignees,
  project, tags (existing and new), checklist, subtask, custom field, default and explicit due times, dependency,
  recurrence, audit log and assignee notification, idempotent retry, voice transcription with name hints, viewer and
  cross-workspace refusal, AI switched off.
- `web-frontend/tests/unit/ai-task-creator.test.ts` (6): local warnings, server/local warning merge, removing and
  excluding drafts, summaries, voice helpers, upload checks.
