# WhatsApp AI Tasks & Ideas: Phase 3, drafts, confirmation and creation

**Date:** 2026-12-13 · **Decision:** `DEC-364` · **Scope:** backend only
**Status:** implemented and tested with scripted model answers. Off by default (`WHATSAPP_ASSISTANT_DRAFTING_ENABLED=false`). Not deployed, not tried with a live AI provider or live WhatsApp.

A person sends a text or voice note, gets one draft to review, and the task or idea is created only after they confirm that exact draft. Normal case: two messages from us, one AI call, no templates.

## 1. Flow

```mermaid
stateDiagram-v2
    [*] --> NEEDS_INPUT: task or idea? who? missing field
    [*] --> AWAITING_CONFIRMATION: draft shown
    NEEDS_INPUT --> AWAITING_CONFIRMATION: answered
    AWAITING_CONFIRMATION --> AWAITING_CONFIRMATION: EDIT (new version, new code)
    AWAITING_CONFIRMATION --> EXECUTING: 1 / confirm
    EXECUTING --> CREATED
    EXECUTING --> APPROVAL_PENDING
    EXECUTING --> FAILED: refused, nothing created
    NEEDS_INPUT --> CANCELLED
    AWAITING_CONFIRMATION --> CANCELLED: 2 / cancel
    NEEDS_INPUT --> EXPIRED: 15 minutes
    AWAITING_CONFIRMATION --> EXPIRED: 15 minutes
    EXPIRED --> AWAITING_CONFIRMATION: RESUME (checked again, new code)
```

State is in `whatsapp_assistant_actions` (migration `20270121000000_whatsapp_assistant_actions`), not only in Redis.

## 2. What people can send

| Message | Meaning | AI |
|---|---|---|
| `task …`, `idea …`, `ek idea hai …` | Draft it | one drafting call |
| anything else | Sorted into task, idea, change, list, help, unclear or other | one small call, then one drafting call if needed |
| `1`, `yes`, `confirm`, `confirm K7P4` | Create the draft | none |
| `2`, `no`, `cancel`, `cancel K7P4` | Discard it | none |
| `edit K7P4 title …`, `edit priority high` | Change it | none |
| `edit K7P4 due Friday`, `make it Friday` | Draft it again from the original words plus the change | one or two calls |
| `resume`, `status`, `my tasks`, `help`, `workspace` | Show again, show result, and so on | none |
| `ok`, `thanks` | Never a confirmation; reminds about an open draft, otherwise silent | none |

## 3. Services used

| Step | Call | Enforces |
|---|---|---|
| Sort | `AiEngineService.structured`, feature `assistant.whatsapp_intent` | plan, budget, `ai.use`; fixed list of answers |
| Task draft | `AiTaskCreatorService.draft({ format: 'quick', maxTasks: 2 })`, then `validate` | `task.create`, catalogue of allowed people and projects |
| Idea draft | `IdeaAiService.structure` | `idea.create` |
| Create task | `AiTaskCreatorService.create` → `TaskUnifiedService` | all task rules, approvals, audit, notifications |
| Create idea | `IdeasService.create(…, { sourceKey })` | all idea rules, audit, notifications |

Permissions are checked when drafting, again at confirmation, and again inside the creating service.

## 4. Decisions

- **The preview shows everything that is saved.** Task drafts too long for one message are refused. For ideas only title, summary and category are kept; the AI's extra sections (risks, effort, benefits) are not saved because the person did not write or see them. Ideas are private to their author, the app's default.
- **Nobody named** → assigned to the sender, shown in the preview. **Two people share the name** → a numbered question. **Not allowed to assign that person** → a question, never a silent change.
- **Several tasks in one message** → asks to send them one at a time.
- **Several drafts open** (at most 5) → a bare `1` is not guessed; the code is needed.
- **Codes** look like `K7P4`, change with every version and work only for the same person on the same WhatsApp number.

## 5. Exactly once

1. Confirming is a compare-and-set from `AWAITING_CONFIRMATION` to `EXECUTING` on version, code and expiry.
2. The item carries a key that is unique in the database: `tasks.idempotency_key = wa-<action>:T1`, `workspace_ideas.source_key = wa-<action>` (new column).
3. After an unclear failure the item is looked up. Found: reported as created. Not found: the same message is retried with the same key.
4. `last_event_id` makes a message that is handled twice after a crash change nothing. Without it, "1" answering *who?* could be read again as *create*; a test proves this.
5. Executions older than 10 minutes are settled by looking the item up, never by creating.
6. A reply that cannot be sent does not affect the item. `status` returns the result.

## 6. Tests

`test/e2e/whatsapp-drafting-postgres.e2e-spec.ts` (36 tests, real PostgreSQL and real task and idea services), `test/unit/whatsapp-assistant-phase2.spec.ts` (message reading). Run:

```bash
NODE_OPTIONS=--max-old-space-size=4096 TEST_DATABASE_URL=<local>/task_management_whatsapp_test npx jest -i --config test/jest-e2e.json whatsapp-drafting --forceExit
```

## 7. Known limits

- How well the model sorts and drafts real Hindi, Hinglish and English messages is not measured; the tests script its answers.
- Pending approval was tested by setting the approval hold directly, not with a configured approval rule.
- Buttons are not sent, although the vendor supports them; quoted replies are not used, codes are.
- If the server stops between saving a task and starting its approval, the task exists without the approval. This is how task creation already behaves for every client.
- Replies are in English only.
- Phase 4 is still open: workspace settings page, limits and budgets, 90-day retention (now also for `whatsapp_assistant_actions`), monitoring.
