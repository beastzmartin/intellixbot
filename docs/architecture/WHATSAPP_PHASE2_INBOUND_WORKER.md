# WhatsApp AI Tasks & Ideas: Phase 2, inbound worker

**Date:** 2026-12-13 · **Decision:** `DEC-363` · **Scope:** backend only
**Status:** implemented and tested against stand-ins. Every flag is off by default. Not deployed, and no live WhatsApp request was made.

Phase 2 turns stored WhatsApp messages into authorized, normalized input. It never creates or changes a task or an idea.

## 1. IntellixAPI contract

Source: the vendor's published Postman collection, "API Documentation" (`documenter.getpostman.com/view/14215086/2sA3e2hAeY`), read in full on 2026-12-13. The owner has not supplied an exported JSON file; compare it with this table if one arrives.

| Question | What the collection shows | What the code does |
|---|---|---|
| Messaging auth | `Authorization: Bearer {{access-token}}` on all WhatsApp Channel APIs | `INTELLIX_ACCESS_TOKEN`, as before |
| `INTELLIX_API_KEY` | CRM and workspace APIs use an `API-KEY` header | Not used by the assistant. Never send it to `/messages` |
| Free-form text | `POST {domain}/api/meta/{version}/{phone_number_id}/messages`, `type: "text"`, `text.body` | Matches phase 1 |
| Buttons | `type: "interactive"`, `interactive.type: "button"`, `action.buttons[].{type:"reply",reply:{id,title}}` | Taps are understood; sending stays off |
| Lists | `interactive.type: "list"`, `action.sections[].{title,rows[].{id,title,description}}` | Taps are understood; sending stays off |
| Media | `GET {domain}/{version}/{media_id}` with Bearer. **No response is documented** | Uses `{INTELLIX_API_URL}/{version}/{media_id}`, the path the live admin tab already uses, and expects `{url, mime_type, …}` |
| Webhooks | `POST {base-url}/v2/webhook` with `title`, `active`, `events`, `url`. **No secret, signature or custom header** | See section 2 |

Still unknown: the media response and its download host (the collection path has no `/api/meta`, ours has), and live behaviour of text and interactive sends.

## 2. Who is trusted

A phone number in a webhook is only as good as the proof of who sent the webhook.

| Route | Proof | `authenticity` | Acted on |
|---|---|---|---|
| `POST …/webhooks/whatsapp` | valid `X-Hub-Signature-256` | `SIGNED` | yes |
| `POST …/webhooks/whatsapp/platform/:key` | `INTELLIX_WEBHOOK_URL_KEY` (32+ characters) | `URL_KEY` | yes |
| `POST …/webhooks/whatsapp` with `INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true` | none | `UNSIGNED` | **never**; stored for the admin tab only |
| `POST …/webhooks/whatsapp/:id` (workspace number) | the connection's own app secret | `SIGNED` | yes |
| rows from before this migration | unknown | `NULL` | never |

IntellixAPI cannot sign, so production needs the keyed URL before the assistant can work. Register the keyed URL **instead of** the old one: if both are active, the unsigned copy may be stored first and the message is then ignored. Use a random key (`openssl rand -hex 32`), never an encoded email, name or phone number. The key is in the URL: the backend masks it in its own request log, and reverse-proxy access logs must not record it either.

## 3. Worker

```mermaid
stateDiagram-v2
    [*] --> RECEIVED: stored by the webhook
    RECEIVED --> PROCESSING: claimed
    PROCESSING --> PROCESSED
    PROCESSING --> IGNORED: not for us
    PROCESSING --> RECEIVED: temporary failure, nextAttemptAt set
    PROCESSING --> FAILED: 4 attempts used
    PROCESSED --> RECEIVED: was waiting for a workspace choice
```

- One `HubJobsService` job per conversation (`WHATSAPP_INBOUND_PROCESS`). A PostgreSQL advisory lock plus a 5-minute lease lets one worker into a conversation at a time, across servers.
- Retries after about 10 s, 30 s and 90 s. Messages older than 1 hour are closed as `STALE`.
- The outcome and reply text are saved together, then the reply is sent. A failed reply never repeats the work and is never re-sent automatically.
- A sweep every minute recovers lost jobs, abandoned claims and saved replies that were not sent.
- `processNote` holds a reason code for operators, never message content.

## 4. Identity and workspace

- Exact match on the full international number, one account only, phone verified, account active. No matching on last digits.
- Unknown, unverified, inactive or ambiguous senders get no reply, media download or AI call.
- A workspace must be listed in `WHATSAPP_ASSISTANT_PILOT_WORKSPACE_IDS` and the person must have `task.create` or `idea.create` there, checked by `AuthorizationService` on every message.
- Platform number: one workspace is used automatically, otherwise the last choice (24 h), otherwise a numbered list (10 min). Messages sent before the answer wait, up to 10.
- Workspace number: always that workspace.
- Workspace numbers also hear from the workspace's customers. Their messages are stored only while the assistant is on for that workspace, and the text is erased once the sender turns out not to be an eligible member.

Session keys: `wa:assistant:{selection|recent}:{platform:<phoneNumberId>|conn:<connectionId>}:<userId>`. If Redis is down the event is retried.

## 5. Voice

Permission, plan and budget are checked first, then the audio is downloaded with the receiving number's own token, then transcribed by `AiTaskCreatorService.transcribe` (or `IdeaAiService.transcribe` for people who may only create ideas). The transcript is stored at once, so a retry does not pay twice. Tokens go only to the provider host, `lookaside.fbsbx.com` and `WHATSAPP_ASSISTANT_MEDIA_HOSTS`, over HTTPS, without redirects. Limits: 120 seconds and 2 MB. Audio is never written to disk. Spoken "stop" or "yes" is content, not a command.

If the real download host differs, the event shows `VOICE_REFUSED:MEDIA_HOST:<host>`; add that host to `WHATSAPP_ASSISTANT_MEDIA_HOSTS`.

## 6. Phase 3 hand-off

Done in phase 3: see [WHATSAPP_PHASE3_DRAFTING.md](WHATSAPP_PHASE3_DRAFTING.md). The contract: implement `AssistantInputHandler` and provide it under `WHATSAPP_ASSISTANT_INPUT_HANDLER` (`whatsapp-assistant.types.ts`). It receives `AssistantInput` (actor, workspace, capabilities, text, intent hint, command) and returns a reply. It must be idempotent on `eventId` and re-check permissions before any write. Until it exists, people are told that creating tasks and ideas is not available yet.

## 7. Phase 1 defect fixed

With the real `PhoneService`, both `sendReply` and `IntellixService.sendTextMessage` normalized bare digits a second time: `+919876543210` became `91919876543210`, so replies would have gone to a wrong number and the 24-hour window was looked up under a wrong key. Phase 1 tests did not use `PhoneService`. Covered now in `test/unit/whatsapp-assistant-phase2.spec.ts`.

## 8. Turning on a pilot (owner approval needed for each step)

1. Push, then deploy. The migration `20270120000000_whatsapp_inbound_worker` only adds columns and indexes.
2. Set `INTELLIX_WEBHOOK_URL_KEY` on the server and change the webhook URL in IntellixAPI to the keyed one. Subscribe to `incoming` at least.
3. In the admin WhatsApp tab, check that a new message shows `authenticity: URL_KEY`. Then set `INTELLIX_WEBHOOK_ALLOW_UNSIGNED=false`.
4. Set the pilot workspace ids, `WHATSAPP_ASSISTANT_ENABLED=true` and `WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED=true`. Sends may be billed. Send `help` from a pilot phone.
5. Set `WHATSAPP_ASSISTANT_PLATFORM_VOICE_ENABLED=true` and send one voice note.

6. Set `WHATSAPP_ASSISTANT_DRAFTING_ENABLED=true`, send `task …`, and confirm one draft.

To stop: `WHATSAPP_ASSISTANT_ENABLED=false`.

**Removing the old address is a second, separate release.** The owner wants the un-keyed `…/webhooks/whatsapp` gone. Order: (1) release the keyed address, (2) set `INTELLIX_WEBHOOK_URL_KEY` on the server and restart, (3) change the URL in IntellixAPI and see a message arrive with `URL_KEY`, (4) only then release the removal. Doing step 4 earlier stops all inbound platform messages. The tested removal is ready as a local patch, `.private/remove-unkeyed-whatsapp-webhook.patch` (git-ignored; apply with `git apply`). It also changes the admin web page, so release backend and web together.

## 9. Known limits

- No saved default workspace and no workspace setting yet (phase 4); the pilot list is an environment variable.
- No retention for `whatsapp_inbound_events` yet (phase 4).
- Integration jobs run one after another in each server process, so a slow transcription delays other integration jobs.
- `RedisService` stops reconnecting after three failed attempts; the backend then needs a restart.
- On workspace numbers, the older STOP/START code still matches the last ten digits among that workspace's members.
