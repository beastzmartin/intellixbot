# 11 — WhatsApp Integration

> **Audit Scope**: WhatsApp inbound webhooks, Cloud API integration, user identity & workspace resolution, phone-number normalization, assistant conversation state & policy enforcement, task/attendance/approval actions via WhatsApp, STOP/START opt-out handling, notification webhooks, and external provider contract boundaries.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-029`, `PHX-031`.

---

## 1. Module Coverage & Architectural Assessment

WhatsApp Business integration spans multiple services:
- `backend/src/modules/whatsapp/whatsapp-inbound.service.ts` (`150-255`)
- `backend/src/modules/whatsapp/whatsapp-identity.service.ts` (`1-161`)
- `backend/src/modules/whatsapp/whatsapp-assistant-policy.service.ts` (`140-345`)
- `backend/src/modules/whatsapp/whatsapp-assistant-conversation.service.ts` (`133-240`)
- `backend/src/modules/whatsapp/whatsapp-assistant-drafting.service.ts` (`855-955,980-1185`)
- `backend/src/modules/whatsapp/whatsapp-cloud.service.ts` (`692-795`)
- `backend/src/modules/notifications/notification-webhook.service.ts` (`50-155`)

Observed architectural strengths:
- **`WhatsappIdentityService` (`whatsapp-identity.service.ts:1-161`)** normalizes E.164 phone numbers consistently (`:44-48`) when mapping authenticated inbound users and supports multi-workspace selection boundaries via `WhatsappAssistantPolicyService` and `WhatsappAssistantConversationService`.
- Drafting & action confirmation safeguards exist inside `WhatsappAssistantDraftingService`.

Key defects and architectural fragmentation found:
1. **10-Digit Suffix Phone Matching Collision in STOP/START Opt-Out (`PHX-029`, P1)** — `whatsapp-cloud.service.ts:776-778` bypasses normalized full E.164 lookup and matches users via `endsWith: from.slice(-10)`.
2. **Fragmented WhatsApp Webhook Entrypoints (`PHX-029`, P1)** — inbound Meta/WhatsApp webhooks and status callbacks are split across **3 distinct controllers / 4 paths** (`WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`), increasing signature-validation drift and replay-deduplication maintenance risk.
3. **Unthrottled Webhook & Conversational Flooding (`PHX-012`, P0)** due to the global 60 ms throttle TTL bug.

---

## 2. Detailed Findings

### PHX-029 — WhatsApp STOP/START opt-out uses `endsWith: slice(-10)` collision matching + fragmented multi-controller webhook entrypoints
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: WhatsApp Cloud & Inbound Webhooks
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/whatsapp/whatsapp-cloud.service.ts`, `backend/src/modules/whatsapp/whatsapp-identity.service.ts` (plus split controllers `WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`)
- **Exact line numbers**: `whatsapp-cloud.service.ts:776-778` (vs canonical normalization in `whatsapp-identity.service.ts:44-48`)
- **Relevant function or component**: `WhatsappCloudService.applyInbound`
- **Root cause**: While `WhatsappIdentityService` normalizes full international E.164 numbers (`+countryCode...`), `WhatsappCloudService.applyInbound` handles STOP/START opt-out messages by querying `endsWith: from.slice(-10)`. Additionally, inbound WhatsApp webhook/callback routes are split across three separate controllers (`WhatsAppInboundController`, `IntegrationCallbacksController`, `NotificationWebhooksController`).
- **Current behavior**:
  1. Two international users whose national 10-digit subscriber suffixes collide across different country codes (e.g., `+1 9876543210` vs `+91 9876543210`, or shorter national plans) can inadvertently opt another user in/out of WhatsApp notifications when texting `STOP`/`START`.
  2. Webhook verification, deduplication, and payload parsing are duplicated across fragmented controllers.
- **Expected behavior**: Route STOP/START user resolution through the exact same normalized full-E.164 resolver (`WhatsappIdentityService`), and consolidate Meta/WhatsApp webhook ingestion behind one single signature-verified, idempotent ingress router.
- **Affected roles**: International multi-country organizations, any end user receiving WhatsApp reminders/OTP/alerts.
- **Required conditions**: Multi-country customer base with overlapping trailing 10 digits sends `STOP`/`START`.
- **Business impact**: Unauthorized suppression of critical task/approval notifications for another user in a different country, or unintended re-opt-in; higher regression risk across split webhook controllers.
- **Security impact**: Cross-user identity collision & opt-out spoofing across country codes.
- **Founder explanation**: When someone sends "STOP" on WhatsApp, part of the backend only checks the last 10 digits of the phone number without the country code — so someone in another country with the same last 10 digits could accidentally silence your notifications.
- **Safe local verification procedure**: Seed synthetic User A (`+1 9990001111`) and User B (`+91 9990001111`) in local integration tests; simulate verified inbound `STOP` payload from `+91 9990001111` into `applyInbound` and verify whether User A's preference changes.
- **Recommended fix**: Replace `endsWith: from.slice(-10)` in `whatsapp-cloud.service.ts:776-778` with `WhatsappIdentityService` strict E.164 normalization/lookup, and unify the fragmented webhook controllers into one audited Meta Cloud webhook entrypoint.
- **Regression tests required**: Integration test with international colliding suffixes (`+1` vs `+44`/`+91`) verifying isolated opt-out; webhook controller consolidation/signature-check tests.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. External Provider Boundary & Unverified Items

To comply strictly with Audit Rule 8 and §17 ("Separate current implementation findings from external provider policy questions that require official documentation verification"):
- **Verified in repository code**: Signature verification paths (`NotificationWebhookService`, `WhatsappInboundService`), opt-out logic, E.164 matching in `WhatsappIdentityService`, and multi-workspace assistant conversation state tracking.
- **Requires External Verification Against Official Docs / Sandbox (NOT executed in audit)**:
  - Meta WhatsApp Business Cloud API v19+/v20+ exact 24-hour Customer Service Window template enforcement edge cases when using IntellixAPI/Meta Cloud templates in production.
  - Real carrier/WhatsApp delivery receipts (`SENT`/`DELIVERED`/`READ`) and OTP delivery latency (`AGENTS.md` §1.4 marks OTP Provider Docs `BLOCKED`).
  - No live WhatsApp messages or external webhook calls were sent during this read-only audit.

---

## 4. Verification Status Summary
- `PHX-029` (`slice(-10)` collision + 3 split controllers) confirmed in source; must be resolved alongside `PHX-012` (throttle TTL) before exposing multi-country WhatsApp production traffic.
