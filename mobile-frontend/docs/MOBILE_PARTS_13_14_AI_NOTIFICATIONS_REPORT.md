# Mobile Parts 13 & 14 — AI Engine & Assistant, Notification & Communication Center

Date: 2026-12-18. Mobile only. Uncommitted, not pushed, not deployed, **not built or run on any device**
(no Android SDK, Xcode or CocoaPods on this machine). No backend change, no schema change, no migration.

## How this pass was scoped
The brief covers ~50 workstreams. The audit found most of the backend already in place (AI engine with
routing/fallback/billing/limits, prompt registry, Ask with read-only lookups, notification engine with
providers, preferences, retries, callbacks, digests, wallet holds) and much of the mobile side too. This pass
fixed what was broken on mobile and added the native screens with the largest gap, using existing endpoints
only. Nothing that needs new backend APIs was faked.

## Part 13 — AI

### Inspected and already working (unchanged)
- AI Task Creator (text + voice → drafts, validate, regenerate, idempotent create, local offline drafts).
- Voice capture: record / pause / resume / stop, background → pause, file picker, size and duration limits,
  language chips from `GET /ai/voice/capabilities` (Auto, English, Hindi, Hinglish, Bengali, Assamese…),
  editable transcript before use, microphone-permission guidance.
- Ideas AI (structure, actions, similar, discussion summary, proposal, task plan) and Reports AI insights.
- Proof AI summary card on task detail (advisory, human approval kept).
- Push registration lifecycle (sign-out unregister, token rotation, upsert moves token to current account).

### Confirmed defect fixed
- **AI usage & credits showed "—" everywhere.** `WorkspaceAiBillingSchema` expected flat fields
  (`creditBalanceUsd`, `voiceMinutesRemaining`, `billingMode`) that `GET /ai/billing` never sends; the real
  answer is nested (`billing`, `credits`, `thisMonth`, `limits`, `voice`, `features`). Both the AI Assistant
  sheet and Billing → AI credits now read the real shape (`aiBillingSummary.ts`). Overview `rights` keys
  corrected to `canUse/canRead/canManage`; overview `limits` (max input chars, audio bytes/seconds) now used.

### Added
- **Ask about my work** (`AiAskScreen`, route `AiAsk`, More → Ask about my work): conversation view over
  `POST /ai/ask`; suggested questions matched to the server's six lookups; text and voice input (voice uses
  the workspace `/ai/transcribe` endpoint and puts the transcript in the box for review); Stop (cancels the
  wait and says the server may still finish and count it); Ask again; Edit question (drops later answers);
  Share/copy; each answer tagged *AI · advisory* with the lookups it ran and its request reference; workspace
  shown in the header; offline and AI-unavailable banners; answers arriving after a workspace switch are
  dropped.
- **Conversation history on the device** (`aiConversationStore.ts`): per account + workspace, re-checked on
  read and write, 30-day retention, 50 conversations × 60 messages cap, search, rename, delete, delete all;
  added to the sign-out/lock wipe list. Never sent to any server, so never in team search or analytics.
- **AI error messages** (`aiErrors.ts`): every backend `AI_*` code mapped to plain text; only transient
  failures are marked retryable, so the app never loops on chargeable requests.
- **Writing assistant upgrade**: rewrite styles are the server's eight modes (improve, shorten, expand, fix
  grammar, professional, friendly, simplify, bullet points); language chips for translate; original next to
  the AI result; share, edit result, discard; input length checked against the platform limit.

### Web-to-mobile AI parity
| Capability | Mobile | Note |
| --- | --- | --- |
| Text generate / rewrite / summarise / translate | Working | Part 13 upgrade |
| Ask about my work | Partial (new) | No streaming, attachments or record links — not offered by the endpoint |
| AI Task Creator (text, voice, multi-task, validate) | Working | unchanged |
| Voice transcription, multilingual | Working in source | device run pending |
| Ideas AI, Reports AI insights, Proof AI summary | Working | unchanged |
| AI usage, credits, limits | Fixed | was broken (schema) |
| AI expense / receipt extraction | Missing everywhere | no backend API |
| AI automation drafting, workload intelligence, AI action review gateway, daily AI briefing | Missing | need new backend endpoints; not faked |
| Model / provider admin | Web (Super Admin) only | by design (C1) |

### AI model, transcription and billing
No model IDs or prices in the app. Models, fallbacks, limits, credits and charges all come from the
backend; transcription uses the configured workspace model through the backend. Wallet reservation, capture
and release are server-side and unchanged.

## Part 14 — Notifications

### Inspected and already working (unchanged)
Unified inbox (tabs, search, filters, read/unread/archive/restore, snooze, acknowledge, mute, mark all read,
server unread counts, secure deep links that re-check membership), personal preferences matrix, quiet hours
with time-zone validation, channel consents, devices, announcements, push receipts, Alerts & wallet (sender
modes with charge acknowledgement, spend pause, low-balance alert, channel health, recent failures).

### Added
- **Delivery center** (`NotificationDeliveriesScreen`, More → Delivery center; also linked from Alerts &
  wallet): server-side filters (status, channel, module, search) and pagination, counts from the server total;
  detail sheet with channel, masked recipient, timestamps, sender/provider, template, attempts, error and
  billing (only when the server includes it); **Retry** only when the server's `actions.retry` is true;
  unknown outcomes get *It was sent / It was not sent* (commit or release the hold), never a retry. Status
  wording never calls a provider-accepted message "delivered".
- **Notification analytics** (`NotificationAnalyticsScreen`): 7/30/90-day totals from the server series,
  provider-confirmed vs accepted, failures (tap → failed deliveries), per-day/week chart, sender split,
  median send time, top errors, fallbacks, wallet reconciliation (billing rights), in the wallet's currency.
- Capabilities `notifications.logs` (`notifications.logs.view`) and `notifications.retry`.

### Web only (by design)
Event settings, rules, templates (incl. WhatsApp/email template studio), escalations, digests schedule,
customer-owned WhatsApp/SMTP credential editing, exports.

### Customer-owned WhatsApp exemption
Not changed. The sender-mode screen (existing) shows the route and asks for charge acknowledgement only when
an official paid route is possible; delivery detail shows `billingMode` as recorded by the server.

## Shared backend / API changes
None. New mobile API paths only: `ai/ask`, `ai/transcribe(/upload)`, `notifications/deliveries/{id}`,
`/retry`, `/resolve`, `notifications/analytics` (all existing endpoints).

## Tests
| Check | Result |
| --- | --- |
| New `mobile-p1314-ai-notifications.test.tsx` | 19/19 |
| Updated `part8/ai.test.ts`, `notification-command-center.test.tsx`, `design/part2-graphite-screens.test.tsx`, `native-platform-readiness.test.ts` | pass |
| Mobile full Jest | 106 suites passed (12 live suites skipped), 1,515 tests passed, 0 failed |
| Mobile `tsc` / ESLint errors / permission drift / API drift | 0 / 0 / OK (368) / OK |
| Backend | not run (no backend change) |
| Android / iOS builds, microphone, push, devices | **not run** |

## Remaining blockers and gaps
1. Device QA: microphone, recording interruptions/calls, file picker, transcription, push on physical
   devices, deep links, keyboard on tablets.
2. Backend work needed before mobile can offer: Ask over approvals/HR data and record ids for links;
   streaming; AI receipt extraction (vision); AI automation drafting; AI action review gateway; workload
   intelligence; daily AI briefing; server-side conversation storage (only if cross-device history is wanted).
3. Push stays off until the Firebase config files are added (unchanged from Part 1).
