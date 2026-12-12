# WhatsApp ↔ Task Creation: Audit & Integration Plan

Date: 2026-12-12. Scope: backend only. Status of the vendor API: credentials/docs not yet supplied (the platform number already sends OTPs via IntellixAPI).

## 1. What exists today

| Area | Finding |
|---|---|
| Outbound (platform number) | `IntellixService` sends templates (OTP, invitations, reminders, reports) through IntellixAPI (Meta Cloud API v19). Config in `config/intellix.config.ts`. |
| Outbound (workspace-owned number) | Integrations Hub `WhatsAppCloudService` + `ChannelRouterService`: per-workspace WABA, encrypted credentials, template map, consent (STOP/START). |
| Inbound (workspace number) | `POST /integrations/webhooks/whatsapp/:id` (signed, per connection). Handles delivery receipts and STOP/START only. Message text is **not** stored or acted on. |
| Inbound (platform number) | **None before this change.** |
| Raw-body capture | `main.ts` already keeps `req.rawBody` for any URL containing `/webhooks/`. |
| Task creation paths | Manual `TasksService.createTask`, unified `TaskUnifiedService.createUnifiedTasks`, and the AI Task Creator (`AiTaskCreatorService.draft → validate → create`). All enforce `TASK_CREATE` permission, plan limits, approvals, audit. |
| Identity | `users.phone_number` (unique) + `phone_verified_at`. Only verified phones are trustworthy. |
| Env names | `.env.example` already reserves `INTELLIX_WEBHOOK_VERIFY_TOKEN` and `INTELLIX_WEBHOOK_SIGNING_SECRET`. |

## 2. Gaps / risks
1. No inbound path for the platform number, and no durable record of inbound messages.
2. A WhatsApp sender has no workspace context. A user may belong to several workspaces; the target workspace/list must be chosen explicitly.
3. Anyone can message the number. Sender must match a **verified** phone, be ACTIVE, and hold `TASK_CREATE` in the target workspace. Never trust `from` without a valid webhook signature.
4. 24-hour customer-service window: free-form replies are only allowed within 24h of the user's last message; otherwise a template is needed.
5. AI output is a draft; per project rules a person must confirm before it becomes a task.
6. Voice notes need media download (needs the vendor token/endpoint, unknown until docs arrive) → transcription via the existing `AiTaskCreatorService.transcribe`.
7. Message text is personal data: needs retention (suggest 30–90 days via the data-retention module).

## 3. Delivered now: platform webhook receiver
- `GET  /api/v1/integrations/webhooks/whatsapp`: Meta handshake, constant-time compare with `INTELLIX_WEBHOOK_VERIFY_TOKEN`.
- `POST /api/v1/integrations/webhooks/whatsapp`: verifies `X-Hub-Signature-256` (HMAC-SHA256 over raw body, `INTELLIX_WEBHOOK_SIGNING_SECRET`). **Fails closed** when the secret is unset. Always returns 200 quickly after storing.
- Stores messages and delivery receipts in new table `whatsapp_inbound_events` (additive migration `20270119000000_whatsapp_inbound_events`), idempotent on `provider_event_id` (`msg:<wamid>` / `status:<wamid>:<status>`), so Meta retries are harmless.
- Files: `integrations-hub/messaging/whatsapp-inbound.{service,controller}.ts`, wired in `IntegrationsHubModule`; tests `test/unit/whatsapp-inbound.spec.ts`.
- It deliberately **does not create tasks yet**.

> The payload shape is the standard Meta Cloud API webhook (same one the existing workspace receiver parses). If IntellixAPI wraps/re-signs it differently, only `parseWhatsAppWebhook` and `assertSignature` change.

## 4. Proposed flow: WhatsApp → task

```mermaid
flowchart TD
  A[Webhook: signed message stored] --> B[Worker picks RECEIVED events]
  B --> C{Sender phone matches verified ACTIVE user?}
  C -- no --> X[IGNORED + optional 'link your number' reply]
  C -- yes --> D{Which workspace?}
  D -- one --> E
  D -- several --> D2[Reply with numbered workspace choice, store pending state]
  D2 --> E[AiTaskCreatorService.draft in user's context]
  E --> F[Reply with summary: 1 Confirm / 2 Cancel]
  F -- Confirm within TTL --> G[AiTaskCreatorService.create -> unified creation path]
  G --> H[Reply with task link]
```

Rules for the processor (next phase):
- Run as a queue/worker (`HubJobsService` exists) so the webhook stays fast; mark events PROCESSED / IGNORED / FAILED.
- Act **as the matched user**: all RBAC, plan, approval and audit rules apply unchanged.
- Two-step confirmation; pending state in Redis with a TTL; commands: `new <text>`, `my tasks`, `done <n>`.
- Per-user rate limit and a workspace setting to enable the feature (default off).
- Replies: free text inside 24h window, otherwise an approved template (`INTELLIX_*_TEMPLATE`).
- Outbound replies reuse `IntellixService`; STOP/START consent reuse the existing logic.

## 5. Needed from you
1. IntellixAPI docs: inbound webhook format and signing method, how to register the webhook URL, media download endpoint, sending free-form text.
2. Values: `INTELLIX_WEBHOOK_VERIFY_TOKEN`, `INTELLIX_WEBHOOK_SIGNING_SECRET`.
3. Product decisions: default workspace rule for multi-workspace users; is the feature per-workspace opt-in; allowed commands.
4. Deploy: push to GitHub first, then `deploy-backend.sh` (backs up DB; migration is additive and uses `migrate deploy`).
