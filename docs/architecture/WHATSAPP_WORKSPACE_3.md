# WhatsApp conversational workspace 3.0 (`DEC-368`)

Status 2026-12-14: built and tested with stand-ins for the provider and the AI. Not deployed. Buttons and lists have never been sent to a real phone.

## 1. What was there and is reused

Nothing was built twice. The webhook inbox, per-conversation worker with leases and retries, exact phone identity, 24-hour window check at send time, durable drafts with compare-and-set confirmation, voice download and transcription, limits, retention and the monitor are those of phases 1 to 4 (`WHATSAPP_PHASE1` to `WHATSAPP_PHASE4` documents). Tasks, ideas, approvals, permissions and AI run through `AiTaskCreatorService`, `TasksService`, `IdeasService`, `IdeaAiService`, `ApprovalsService`, `AuthorizationService` and `AiEngineService`, as the person who writes.

| New file (`backend/src/modules/integrations-hub/messaging/`) | Job |
|---|---|
| `whatsapp-message.ts` | Turns a reply into buttons or a list within WhatsApp's limits, or says it cannot |
| `whatsapp-assistant-language.ts` | English, Hindi and Hinglish: detection and wording per conversation |
| `whatsapp-draft-edit.ts` | Corrections that need no AI |
| `whatsapp-assistant-workspace.service.ts` | Greeting, menu, task lists, details, task search, ideas. Reads only |

Changed: router, conversation, drafting, preview, reply, session, worker, settings and retention services; `IntellixService.sendTextMessage` and `WhatsAppCloudService.sendSessionText` accept a ready `interactive` object and a quoted message. The OTP path is untouched.

## 2. Provider capabilities

| Capability | State |
|---|---|
| Free-form text on the platform number | Enabled on the server; no real assistant conversation confirmed yet |
| Reply buttons, lists with sections, link button (`cta_url`), headers, footers, quoted replies | In the vendor's public API documentation with the same payloads; `TESTED` with a stand-in; switched on for the live number by the owner's decision of 2026-12-14 (`DEC-370`) |
| Voice on either number | `TESTED`; off; the vendor does not document its media answer |
| WhatsApp Flows, outgoing media | Not built: no flow needs them |
| Templates | Never used by the assistant |

If the provider definitely refuses a button message (HTTP 400, 404, 415, 422, 501 or Meta 100, 131008, 131009, 131051), the same answer goes out once as text. Three refusals in a row, or one that says the type is unknown (404, 415, 501, 131051), turn buttons off for that number for an hour. An error body with HTTP 200 counts as a refusal. After a timeout, a network error or HTTP 5xx nothing is sent again, because the first message may have arrived.

```json
{ "messaging_product": "whatsapp", "recipient_type": "individual", "to": "<digits>",
  "type": "interactive", "context": { "message_id": "<only when quoting>" },
  "interactive": { "type": "button", "body": { "text": "..." },
    "action": { "buttons": [
      { "type": "reply", "reply": { "id": "d:K7P4:ok", "title": "Confirm & create" } },
      { "type": "reply", "reply": { "id": "d:K7P4:edit", "title": "Edit details" } },
      { "type": "reply", "reply": { "id": "d:K7P4:no", "title": "Cancel" } } ] } } }
```

### What people see (`DEC-370`)

- A first line in bold becomes the header of the message (up to 60 characters); previews also have a footer.
- The menu and task lists are grouped: Tasks, Ideas, More; Overdue, Due today, Later.
- "Edit details" on a task draft opens a list of ready-made changes (deadline, priority, assign to me). They use the same rules as typed corrections: no AI call and no daily request.
- A button message may hold 1,024 characters. A longer preview goes out as a list (4,096), so it keeps its answers and every word.
- Every answer without choices of its own gets up to three next steps, by permission: create, my tasks, menu. Expired and failed drafts offer "Open draft again"; several open drafts become a list.
- An unknown number gets its one hint a day with a button that opens the sign-in page.

Documented by the vendor but not used: Flows (a form must first be published in the WhatsApp account), reactions, location and address requests, catalogue messages.

## 3. Conversation states

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> ACCOUNT_LINK_REQUIRED: unknown or unverified number
  IDLE --> SELECT_WORKSPACE: several workspaces
  SELECT_WORKSPACE --> IDLE: chosen, waiting messages continue
  IDLE --> AWAITING_INPUT: Create task / Capture idea
  AWAITING_INPUT --> REVIEW_DRAFT: text or voice
  IDLE --> REVIEW_DRAFT: request understood
  IDLE --> RESOLVE: name or task is ambiguous
  RESOLVE --> REVIEW_DRAFT: option chosen
  REVIEW_DRAFT --> EDIT_DRAFT: Edit details
  EDIT_DRAFT --> REVIEW_DRAFT: new version, new code
  REVIEW_DRAFT --> EXECUTING: confirmed once
  REVIEW_DRAFT --> CANCELLED
  REVIEW_DRAFT --> EXPIRED: 15 minutes
  EXECUTING --> COMPLETED
  EXECUTING --> APPROVAL_PENDING
  EXECUTING --> FAILED
  EXPIRED --> REVIEW_DRAFT: resume
  FAILED --> REVIEW_DRAFT: resume (new items only)
```

| Where | What | Kept |
|---|---|---|
| PostgreSQL `whatsapp_assistant_actions` | Drafts, questions, confirmations, results (`type` now also `TASK_COMPLETE`, `TASK_START`; `state` also `CHANGED`) | 15 minutes open; content by retention |
| Redis `selection` | Open workspace question | 10 minutes |
| Redis `options` | The numbered list shown last, so a bare "1" means that list and nothing else | 30 minutes, removed by the next question |
| Redis `awaiting` | What the next free text is for | 15 minutes |
| Redis `tasks` | Tasks of a shown list, for its buttons and for "the first task" | 30 minutes |
| Redis `language`, `greeted`, `recent` | Language, one greeting per conversation, last workspace | 30 days, 30 minutes, 24 hours |

Every key contains the receiving number and the account. Lists and drafts also carry their workspace.

## 4. Why a button is safe

A button id is a pointer, not a permission. `d:<code>:ok` names a draft code that belongs to one person, one receiving number and one version of one draft, expires and is claimed once in the database. Every change gives a new code, so old buttons do nothing. `t:` and `x:` ids name a list remembered for one person and a position in it; no database id is ever sent. Button titles are ignored. Starting and completing a task always asks first, and `TasksService` checks permission, proof, checklists and approvals at that moment. "Sent for approval" and "completed" are different answers.

## 5. What costs AI and what does not

- No AI: greeting, menu, lists, details, ideas, workspace choice, buttons, numbers, confirm, cancel, resume, reset, start and complete by position, key or "mark ... as done", and corrections of title, priority, deadline or assignee that are understood completely.
- One small call: a message that does not say what it is. The model picks one intent from a fixed list and copies the words that name a task. It never sees a list of tasks; the search runs in the backend.
- One drafting call for a task or an idea. One transcription per voice note, stored and reused.
- Limits: the decision of 2026-12-14 stays: set by the platform only, not shown to customers, no prices. AI credits follow the AI engine.

## 6. Conversations

```
Hi                                  Good morning, Ana! / Acme Corp / 5 open tasks · 2 due today · 1 overdue  [menu]
Kal 5 baje tak proposal banana hai  Task dekh lein ...  [Confirm karein] [Badlein] [Cancel karein]
make it high priority and deadline Friday   the same draft, new version, no AI
idea Automated weekly reports       Review idea ...  [Save idea] [Create as task] [Cancel]
my tasks                            list of five with [Show more]; a row opens details with [Start] [Mark as done]
complete the first task             Mark this task as done? ...  [Confirm] [Cancel]
the client proposal is finished     Which task do you mean? (when two fit)
(quote a preview) high priority     changes that draft, also when several are open
(unknown number) help               one general hint a day, the same for every reason
```

## 7. Acceptance list

| # | Covered by |
|---|---|
| 1, 3, 4, 6 to 15, 17, 18, 19, 25 (buttons) | `whatsapp-workspace-postgres`, `whatsapp-drafting-postgres` |
| 2, 5, 8, 9, 22, 24, 25, 28 | `whatsapp-inbound-worker-postgres` |
| 16 | `whatsapp-drafting-postgres` (creation), `whatsapp-workspace-postgres` (completion) |
| 20, 21 | `whatsapp-assistant-phase1` (window at send time), `whatsapp-drafting-postgres` (expired draft) |
| 23 | `whatsapp-drafting-postgres` (AI refused), `whatsapp-assistant-controls-postgres` (limits) |
| 26 | `intellix.service` unit tests; OTP code not changed |
| 27 | Not testable here, see section 9. Messages the business number sent itself are dropped |

## 8. Settings

Workspace (`integrations.manage`): `manageTasks` (start and complete, default on) and `language` (`auto`, `en`, `hi`, `hinglish`) join the existing switches. The assistant itself stays off for a workspace until its administrator switches it on.
Server: `WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED` for buttons, lists and quotes.
Migration `20270123000000_whatsapp_conversational_workspace`: five nullable or defaulted columns; rollback file included.

## 9. Open points

0. IntellixAPI has two webhooks for the IntellixBot number, one without the key. Both may stay: a proven copy of a message replaces an unproven one. Removing the one without the key would let `INTELLIX_WEBHOOK_ALLOW_UNSIGNED` be switched off.
1. The owner must check in IntellixAPI that no chatbot, keyword trigger or default reply answers on the IntellixBot number. Two systems would both answer.
2. Buttons have not yet been confirmed on a real phone. Super Admin shows refused messages.
3. Messages of the task rules and AI notes ("You cannot assign tasks to ...") are English in every language.
4. Hindi and Hinglish wordings need a reading by a native speaker.
5. Not built: WhatsApp Flows, outgoing media, a default project setting, asking again about only the unclear part of a voice note, the settings page in the mobile app.

## 10. Rollout and rollback

1. Deploy backend, then web. With buttons off, everything works with numbers.
2. Test with one person: `Hi`, a task, an edit, `my tasks`, `complete 1`.
3. Set `WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED=true`, restart, repeat step 2 with buttons. Super Admin shows failures.
4. Stop at once: Super Admin, Pause everywhere. Buttons only: set the variable to false and restart.
5. Back to the earlier version: deploy the earlier commit. The new columns do not disturb it. Open `TASK_COMPLETE` and `TASK_START` rows expire after 15 minutes.
