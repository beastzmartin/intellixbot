# Automation Studio — Part 6: Notifications, AI, external integrations and provider metering

Status: implemented 2026-12-06 (backend, web run panel, mobile delivery states). Owner decision: platform paid
channels stay blocked for automations (DEC-215 kept, DEC-249).

## 1. What automations can use

| Capability | Key | Billing | Notes |
|---|---|---|---|
| Send a message | `notifications.action.send_message@1` | FREE (in-app, free push) / EXTERNAL (workspace's own SMTP or WhatsApp Cloud, customer-billed by their provider) | Dispatches through `NotificationEngineService` with `occurrenceKey = auto:<operationKey>` and `platformChargeAllowed: false`. Platform email/WhatsApp/paid push are refused (`PLATFORM_CHARGE_NOT_AUTHORIZED`), also at send time in the worker if the workspace connection disappears. WhatsApp needs an approved template name. |
| Queue the task to Google Calendar | `integrations.action.sync_task_calendar@1` | NONE | Queues to assignees' own connected calendars (`GoogleCalendarService.onTaskChanged`). Resolver `google_calendar`. |
| AI classify / summarize / extract / enhance task / suggest assignee | `ai.action.*@1` | `SERVICE_METERED` (`ai_credits`, owner `AiLedgerService`) | Through the Intellix AI Engine with JSON-schema-validated output; the model sees candidate aliases (`c1..cN`), never real ids. Task content only after `assertTaskReadable` for the acting person. Never wallet-metered. |
| Outbound webhook, MCP tools | — | DEFERRED | No destination allow-list/secret store and no tool policy yet (adapter matrix rows explain). |

`GET /api/v1/workspaces/{ws}/automations/adapter-matrix` lists every adapter with its classification; pricing detail
only with `billing.view`.

## 2. Recipients

Groups map to engine recipient types (`recipientPlan`): task creator/assignee/owner, reporting manager, department
manager/heads, project owner/manager, workspace admins, HR managers (`PERMISSION_GROUP` with `hrms.employees.edit`),
named members (`SELECTED_EMPLOYEES`), roles and teams. The engine dedupes and re-checks resource access per recipient
at send time.

## 3. Delivery states and the unknown-outcome fix

`GET /api/v1/automation-runs/{run}/steps/{step}/deliveries` returns per-recipient states (QUEUED, SENDING,
WAITING_QUIET_HOURS, RETRYING, ACCEPTED_BY_PROVIDER, SENT, DELIVERED, READ, FAILED, NOT_SENT, CANCELLED, EXPIRED,
NEEDS_REVIEW). Cost detail only with `billing.view`.

Defects fixed in `NotificationDeliveryService`:
- A provider TIMEOUT used to release the hold and re-send (possible double delivery, unbilled first send). Now:
  `UNKNOWN_OUTCOME` (shown as NEEDS_REVIEW), hold kept and extended 90 days, no retry, no fallback.
- A PROCESSING email/WhatsApp row left by a stopped worker is marked `UNKNOWN_OUTCOME` (`WORKER_INTERRUPTED`).
- `POST /api/v1/workspaces/{ws}/notification-deliveries/{id}/resolve` `{outcome: SENT|NOT_SENT}` (`billing.manage`)
  commits or releases the hold once.
- WhatsApp status webhooks fail closed without a signing secret (**production must set the secret**).

## 4. Web and mobile

Web: `components/automations/RunDetail.tsx` (steps + deliveries), opened from "Latest runs" and from History (Part 7).
Mobile: `features/automations/components/RecentRuns.tsx` (Part 7) shows each message step's delivery states.

## 5. Verification (Part 6)

PG16 `automation-channels-ai-postgres.e2e-spec.ts` 15/15 (sandbox provider sends, channel-router connection state,
OpenRouter client); unit `automation-channel-pack.spec.ts` 5/5. Regression results are recorded with Part 7 in
`AUTOMATION_STUDIO_GOVERNANCE.md` §9.

## 6. Open items

- Attendance registers `attendance.central_wallet.v1` as `verified: true` without DEC-215 approval (flagged, unchanged).
- Outbound webhooks and MCP remain deferred (dependency: destination allow-list + secret store; tool policy decision).
