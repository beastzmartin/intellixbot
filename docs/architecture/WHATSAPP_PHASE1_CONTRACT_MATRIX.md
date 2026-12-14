# WhatsApp AI Tasks & Ideas — Phase 1 Verification, Capability Matrix & Handoff

**Date:** 2026-12-13  
**Scope:** Phase 1 Initial Setup (Backend Only) — Outbound Free-Form Reply, Channel Routing, Customer-Service Window & Dispatch Policy  
**Status:** `IMPLEMENTED (Phase 1 Foundation & Tests)` · All assistant flags **OFF by default** · **No live sends / no DB migrations / Phases 2–4 not started**

> **Updated by phase 2 (2026-12-13):** provider contract, media, API key and recipient numbers are now described in [WHATSAPP_PHASE2_INBOUND_WORKER.md](WHATSAPP_PHASE2_INBOUND_WORKER.md), which wins where the two differ.

---

## 1. Repository Baseline Verified in Source (Part 1A)

| Component | Verified Location | Source Findings |
|---|---|---|
| Platform WhatsApp transport | `backend/src/modules/auth/providers/intellix/intellix.service.ts` | Sends templates via `POST {apiUrl}/{apiVersion}/{phoneNumberId}/messages` (`https://crmapi.intellixapi.com/api/meta/v19.0/...`). Added `buildTextPayload()` and `sendTextMessage()` isolated from `sendAuthenticationOtp()`. |
| Platform config | `backend/src/config/intellix.config.ts`, `backend/src/config/env.validation.ts` | Added optional `INTELLIX_API_BASE_URL`, `INTELLIX_API_KEY`, and `WHATSAPP_ASSISTANT_*` flags (all default `false`). Existing OTP config unchanged. |
| Workspace transport | `backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts`, `channel-router.service.ts` | `IntegrationConnection` (`providerKey='WHATSAPP_CLOUD'`, `scope='WORKSPACE'`, encrypted creds). Added `WhatsAppCloudService.sendSessionText()` pinned strictly to the connection, with canonical phone consent check and zero platform fallback. |
| Platform inbound webhook | `backend/src/modules/integrations-hub/messaging/whatsapp-inbound.{controller,service}.ts` | `GET/POST /api/v1/integrations/webhooks/whatsapp` verified: `verify()` constant-time token check, `assertSignature()` fail-closed HMAC-SHA256 over raw body, stores `WhatsAppInboundEvent` with `skipDuplicates: true`. |
| Workspace inbound webhook | `backend/src/modules/integrations-hub/controllers/public-integrations.controller.ts` | `GET/POST /api/v1/integrations/webhooks/whatsapp/:id` routes to `WhatsAppCloudService.verifyWebhook` / `receiveWebhook`. Currently handles status receipts and `STOP`/`START` consent only; **does not yet persist messages to `whatsapp_inbound_events`** (Phase 2 scope). |
| Media retrieval | `whatsapp-inbound.service.ts` | **Important correction to audit:** `fetchMedia(mediaId)` is **not yet implemented** in `whatsapp-inbound.service.ts`. Must be verified against the exported IntellixAPI Postman collection and implemented in Phase 2. |
| Event storage | `backend/prisma/schema.prisma` (`WhatsAppInboundEvent`) | Table `whatsapp_inbound_events`, `processStatus` default `'RECEIVED'`, `providerEventId` unique (`msg:<wamid>`, `status:<wamid>:<status>`). |
| Phone normalization | `backend/src/modules/auth/services/phone.service.ts` | `normalizeToE164()`, `formatForIntellix()`, `maskPhoneNumber()`. |
| Task & Idea AI services | `backend/src/modules/tasks/ai/ai-task-creator.service.ts`, `backend/src/modules/ideas/services/ideas.service.ts`, `backend/src/modules/ideas/ai/idea-ai.service.ts` | Verified signatures: `AiTaskCreatorService.{context,transcribe,draft,validate,create}`, `IdeasService.create(userId, workspaceId, dto)`, `IdeaAiService.{context,transcribe,structure}`. |
| Queue infrastructure | `backend/src/modules/integrations-hub/core/hub-jobs.service.ts` | `HubJobsService` durable PostgreSQL queue with lease (`JOB_LEASE_MS = 5m`) and exponential backoff (`retryDelayMs`). Ready for Phase 2 worker. |

---

## 2. Provider Capability Matrix (IntellixAPI & Workspace Cloud)

| Capability | Status | Evidence Basis | Notes & Guardrails |
|---|---|---|---|
| Platform template send (OTP / notifications) | `VERIFIED` | Source + mocked unit tests (`intellix.service.spec.ts`) + live OTP usage | Untouched by Phase 1; `authentication_template` remains isolated. |
| Platform free-form session text (`sendTextMessage`) | `UNVERIFIED (Live)` / `TESTED (Mocked)` | Meta-compatible candidate `POST {apiUrl}/{apiVersion}/{phoneNumberId}/messages` (`type: "text"`); unit-tested with mocked `fetch` | Gated behind `WHATSAPP_ASSISTANT_ENABLED=false` & `WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED=false`. Verify against exported Postman collection before enabling. |
| Workspace free-form session text (`WhatsAppCloudService.sendSessionText`) | `TESTED (Mocked)` | Standard Meta Graph API `POST /{apiVersion}/{phoneNumberId}/messages` (`type: "text"`) | Gated behind `WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED=false`. Pinned to verified `IntegrationConnection`; zero platform fallback. |
| Interactive buttons & list messages | `BLOCKED / UNVERIFIED` | No exported IntellixAPI Postman collection body retrieved | Disabled via `WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED=false`. Policy falls back to `SESSION_TEXT` (`templateCount: 0`). |
| Media metadata & audio download (`fetchMedia`) | `BLOCKED / UNVERIFIED` | Method does not exist yet in `whatsapp-inbound.service.ts`; vendor contract unverified | Deferred to Phase 2 after Postman collection verification. |
| `INTELLIX_API_BASE_URL` / `INTELLIX_API_KEY` scheme | `UNVERIFIED` | Owner-supplied env names mapped in `intellix.config.ts` | Do **not** assume Bearer auth or replace `INTELLIX_ACCESS_TOKEN` until Postman collection is verified. |
| Automatic assistant template fallback | `UNSUPPORTED / OFF` | Session-first policy | `WHATSAPP_ASSISTANT_TEMPLATE_FALLBACK_ENABLED=false`. Zero templates in normal or failure flows. |

---

## 3. Session Concept Distinction (Never Conflate)

1. **IntellixAPI provider chatbot session ID** (if present in vendor collection): vendor-side automation/session identifier; unverified.
2. **Meta 24-hour customer-service eligibility window**: tracked monotonically per `(channelKind, receiverPhoneId, canonicalSenderDigits)` from authentic `MESSAGE` timestamps (never `STATUS` receipts, never outbound sends, never ingestion time). Enforced by `WhatsAppAssistantPolicyService` with a 60s safety margin (`WHATSAPP_ASSISTANT_SESSION_SAFETY_MARGIN_SECONDS=60`).
3. **Internal assistant draft / conversation state**: Phase 2/3 Redis + durable draft state, scoped by channel + actor + workspace.

---

## 4. Phase 1 Deliverables & Phase 2 Transport Contract

### Files Added / Modified
- `backend/src/config/intellix.config.ts` — `apiBaseUrl`, `apiKey`, and `assistant.*` flags (all `false` by default)
- `backend/src/config/env.validation.ts` — validation schema for new optional env vars
- `backend/.env.example` — placeholder entries only (no secrets)
- `backend/src/modules/auth/providers/intellix/{intellix.types.ts,intellix.service.ts}` — `IntellixWhatsAppTextRequest`, `buildTextPayload()`, `sendTextMessage()`
- `backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts` — `sendSessionText()`
- `backend/src/modules/integrations-hub/messaging/whatsapp-assistant.types.ts` — `AssistantChannelContext`, `AssistantDispatchDecision`, `AssistantOutboundIntent`, `AssistantSendOutcome`, `Phase2ReplyTransport`
- `backend/src/modules/integrations-hub/messaging/whatsapp-assistant-policy.service.ts` — `WhatsAppAssistantPolicyService`
- `backend/src/modules/integrations-hub/messaging/whatsapp-assistant-reply.service.ts` — `WhatsAppAssistantReplyService` (implements `Phase2ReplyTransport`)
- `backend/src/modules/integrations-hub/integrations-hub.module.ts` — registers & exports policy and reply services
- `backend/test/unit/intellix.service.spec.ts` & `backend/test/unit/whatsapp-assistant-phase1.spec.ts`

### Phase 2 Interface (`Phase2ReplyTransport`)
Phase 2 workers should inject `WhatsAppAssistantReplyService` (exported by `IntegrationsHubModule`):
- Call `recordTrustedInboundTimestamp(channel, senderPhone, inboundTimestamp)` only for verified `MESSAGE` events (never `STATUS`).
- Call `sendReply(intent)` for outbound replies; check `outcome.status` (`ACCEPTED`, `SUPPRESSED`, `DUPLICATE_SUPPRESSED`, `REJECTED`, `UNKNOWN`, `CONFIGURATION_ERROR`).

### Sanitized Sample Request (Mock / Candidate — Do Not Run Live Without Authorization)
```bash
curl -X POST "https://crmapi.intellixapi.com/api/meta/v19.0/<INTELLIX_PHONE_NUMBER_ID>/messages" \
  -H "Authorization: Bearer <INTELLIX_ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "messaging_product": "whatsapp",
    "recipient_type": "individual",
    "to": "91XXXXXXXXXX",
    "type": "text",
    "text": {
      "preview_url": false,
      "body": "Review task: Call client tomorrow"
    }
  }'
```

---

## 5. Next Actions for Claude (Before Enabling or Starting Phase 2)

1. Obtain and inspect the exported **IntellixAPI Postman collection JSON** from the owner to confirm:
   - Exact auth header scheme for `INTELLIX_API_KEY` vs `INTELLIX_ACCESS_TOKEN`
   - Free-form text endpoint/payload compatibility, interactive button/list schemas, and media download contract
   - Signing secret / forwarding contract for inbound platform webhooks
2. Keep `WHATSAPP_ASSISTANT_*` flags `false` until live sandbox verification is authorized.
3. Proceed to **Phase 2** (`WhatsAppInboundEvent` worker, workspace webhook persistence in `whatsapp_inbound_events`, strict E.164 verified-user lookup, workspace pinning/selection, Redis namespaced sessions, and `fetchMedia` + `AiTaskCreatorService.transcribe` voice normalization).
