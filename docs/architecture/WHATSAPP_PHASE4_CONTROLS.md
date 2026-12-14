# WhatsApp AI Tasks & Ideas: Phase 4, controls and operations

**Date:** 2026-12-13 · **Decision:** `DEC-365` · **Scope:** backend, and the two web pages in section 10
**Status:** implemented and tested against stand-ins. Everything is off by default. Not deployed. No live WhatsApp, AI provider or Redis was used.


> **Changed on 2026-12-14 (owner decision):** assistant replies are not charged to anybody. There is no price, wallet hold, plan allowance or "costs accepted" step, and Billing has no assistant tab. Limits are the same for every workspace, set only in Super Admin (`PUT /platform/integrations-hub/whatsapp-assistant/limits`, reason audited, platform settings `whatsappAssistant.*`). Customers neither see nor set them; at a limit they are told to try again later, without a number. Where a section below speaks of prices, wallets or limits per workspace, this note replaces it. The old limit and cost columns stay in the database, unread. AI usage is still handled by the AI engine's own rules.

## 1. Who decides what

A message is handled only if every line says yes, from top to bottom. Nothing is cached except the pause (10 seconds), so a change applies to the next message, also for drafts that are already open.

| Order | Switch | Where | Default |
|---|---|---|---|
| 1 | Assistant on this server | `WHATSAPP_ASSISTANT_ENABLED` | off |
| 2 | Emergency pause | `PUT /platform/integrations-hub/whatsapp-assistant/pause` (reason required, audited, no restart) | not paused |
| 3 | Rollout list | `WHATSAPP_ASSISTANT_PILOT_WORKSPACE_IDS`, `*` = all | nobody |
| 4 | The workspace's own switch | `PATCH /workspaces/:id/integrations/whatsapp-assistant` | off |
| 5 | Number: platform, own | the same endpoint, plus the server's text switch for that number | off |
| 6 | Tasks, ideas, voice | the same endpoint, plus the server's drafting and voice switches | tasks on, ideas and voice off |
| 7 | The person's role, plan, modules, sign-in policy | `AuthorizationService`, AI engine | existing rules |
| 8 | Limits and money | section 2 and 3 | see there |

`GET /workspaces/:id/integrations/whatsapp-assistant` (`integrations.read`) returns the settings, the effective status of each part with a reason (`ENABLED`, `DISABLED`, `PLATFORM_DISABLED`, `PAUSED`, `NOT_IN_ROLLOUT`, `PROVIDER_UNVERIFIED`, `NO_CONNECTION`, `NOT_IN_PLAN`) and usage. Changing needs `integrations.manage`. To switch on, an administrator must choose a number and accept once that messages and AI can cost money (`acceptMessageCosts: true`).

Confirmation before creating is not a setting and cannot be turned off. OTPs and notifications use none of these switches.

## 2. Limits

| Limit | Default | Range |
|---|---|---|
| Messages per person per minute, all numbers | 10 | `WHATSAPP_ASSISTANT_MESSAGES_PER_MINUTE` |
| Text requests per person per day, all workspaces | 100 | 1 to 1000 |
| Voice notes per person per day, all workspaces | 20 | 0 to 200 |
| AI requests per workspace per day | 500 | 1 to 20000 |
| Replies per workspace per month | 1000 | 1 to 100000 |
| Voice note length and size | 120 s, 2 MB | server settings |

Days and months are UTC. Counters are in PostgreSQL (`whatsapp_assistant_usage`) and rise only while below the limit, in one statement, so they hold under simultaneous messages and without Redis. A message counts once however often it is retried. Commands, answers, task lists, STOP and START do not count. The person is told about a limit once a day.

## 3. Money

Each reply has one row in `whatsapp_assistant_sends`: who pays, price, how it was authorized, provider id and outcome. No content.

1. Before AI work: if the reply could not be paid for or the monthly limit is used up, no AI is bought either.
2. Before sending: the monthly limit and the money are reserved. Platform number: plan allowance first, then a wallet hold, with the same rules and budgets as notifications. Own number: the workspace pays Meta directly, so nothing is charged here.
3. After sending: accepted is charged, refused gives everything back, unclear keeps the reservation for 48 hours and stays `UNKNOWN`.
4. A delivery receipt that says "failed" refunds once. If Meta reports whether a message was billable, that is stored.

**No configured rate means the price is unknown, not free.** It is reported that way. AI and transcription are charged by the AI engine as before.

**Fixed here:** in phases 1 to 3 a platform reply was charged only after it was sent, and went out with an empty wallet.

A confirmed task or idea is always created, even if the answer about it can no longer be sent. `status` shows it later.

## 4. Retention

Runs daily inside the existing data retention job and follows its mode: **in `REPORT` mode it only counts**. The platform must be in `APPLY` mode for anything to be removed.

| Data | Kept |
|---|---|
| Message text, transcript, reply text, media id, phone number; draft text | the workspace's period, 7 to 90 days; at once if the account or workspace is deleted |
| The empty rows (ids, codes, results) | 120 days |
| Counters | 400 days |
| Send ledger, wallet records | not deleted; no content |
| Tasks and ideas | never touched |

Messages being handled, replies not yet sent and open drafts are skipped. A workspace under legal hold keeps everything. Audio is never stored. Text and audio go to the AI provider configured for the workspace; its retention rules apply there.

## 5. Monitoring

`GET /platform/integrations-hub/whatsapp-assistant?days=7` (`integrations.read`): state (`DISABLED`, `PAUSED`, `HEALTHY`, `DEGRADED`), warnings, queue age, seconds to answer (p50, p95, p99), outcomes by code, drafts, replies per created item, cost. No text, names or phone numbers.

| Warning | Meaning | Do |
|---|---|---|
| `QUEUE_LAG` | oldest message waits over 5 minutes | check the AI provider; raise `WHATSAPP_ASSISTANT_CONCURRENCY`; or pause |
| `ABANDONED_WORK` | a server stopped in the middle | nothing; the sweep takes over within a minute |
| `UNSETTLED_CREATIONS` | confirmed over 10 minutes ago without a result | nothing; settled by looking the item up |
| `UNCLEAR_SENDS` | the provider did not answer clearly | compare with the provider; never resend by hand |
| `UNSIGNED_WEBHOOKS` | the old address is still in use | finish the move to the keyed address |
| `TEMPLATES` | a template was sent or allowed | must never happen; pause and investigate |

The admin test view now hides what identified people wrote.

## 6. Capacity

Conversations run in their own pool (`WHATSAPP_ASSISTANT_CONCURRENCY`, 4 per server), apart from the other integration jobs. Up to 100 more wait in memory; the rest stay in the queue.

Measured on the development Mac (8 GB, busy), 30 people at once, every message delivered twice, AI answering in 0.4 s: webhook p95 61 ms, all answered in 10.7 s, another integration job started after 0.5 s, other requests p95 187 ms, exactly 30 replies. These are not production figures. With AI taking about 4 seconds, 4 slots handle roughly 60 requests a minute per server.

OTPs are sent inside their own request and do not use this queue. A real OTP load test next to the assistant has not been done.

## 7. Rollout

1. Deploy with everything off. Three additive migrations in total.
2. Move IntellixAPI to the keyed address (phase 2 document, section 8).
3. Set a rate for `whatsapp_messages` if workspaces should pay, after checking the real provider price.
4. Put one workspace in the rollout list, set the server switches for platform text and drafting, then let its administrator switch the assistant on under Integrations, WhatsApp Assistant, with tasks only.
5. Watch monitoring for a few days. Then ideas, then voice, then the workspace's own number.

**Back out:** pause, or switch the workspace off. The migrations stay; older code runs with them. Open drafts expire by themselves.

## 8. State of each capability

| Capability | State |
|---|---|
| Text to task or idea, confirmation, exactly once | `TESTED` (stand-ins) |
| Settings, limits, ledger, retention, pause, monitoring | `TESTED` |
| Keyed webhook, free-form text on the platform number | `TESTED`; not `LIVE_VERIFIED` |
| Platform voice | `TESTED`; the provider's media answer is undocumented |
| Workspace number, text and voice | `TESTED` against Meta's documented format; not `LIVE_VERIFIED` |
| Buttons and lists | vendor format known, sending not built |
| Settings page (web) and Super Admin tab | `TESTED` in a browser with a local backend |
| Settings page (mobile) | not built |

## 9. Open points

- The real price of service messages must be checked with IntellixAPI and Meta before a wider release.
- Spending caps in money come from the existing wallet controls for notifications; there is no separate cap for the assistant.
- Meta's free allowance per phone number is shared by all traffic on that number and is not tracked.
- The AI engine has a circuit breaker; the WhatsApp provider has none. Failed replies are not retried, so an outage cannot pile up sends.

## 10. Web pages

- **Integrations, WhatsApp Assistant** (`/integrations/whatsapp-assistant`, `integrations.manage`): switch, numbers, tasks, ideas, voice and examples for members. It checks the same rules as the server, sends only what changed, and says why something does not work yet.
- **Super Admin, Integrations Hub, WhatsApp assistant**: state, warnings in plain words, server switches, limits, outcomes, and Pause everywhere (a reason is required and audited).

## 11. Removing the old webhook address

Two tested patches, both git-ignored and only on the owner's Mac. Order and conditions: phase 2 document, section 8.

| If the live version is | Apply |
|---|---|
| phases 1 to 3 (`eacdc24`) | `tms-whatsapp-assistant/.private/remove-unkeyed-whatsapp-webhook.patch` |
| phase 4 | `tms-whatsapp-phase4/.private/remove-unkeyed-whatsapp-webhook-phase4.patch` |
