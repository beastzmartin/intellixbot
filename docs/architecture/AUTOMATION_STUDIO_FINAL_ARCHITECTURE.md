# Automation Studio — Final Architecture (Parts 1 and 2)

Decisions: DEC-301 (Quick Rules), DEC-302 (Part 2). Code: `backend/src/modules/automations`, `web-frontend/src/{app,components}/automations`, `web-frontend/src/components/admin/pages/automations.tsx`.

## 1. Shape

```
domain event (outbox) ─┐
schedule clock ────────┤                        ┌─ worker (poll 5 s, FOR UPDATE SKIP LOCKED leases)
due-date sweep ────────┼─► runtime.enqueue ─► automation_runs ─┤   ordered steps, retries, waits, UNKNOWN outcomes
signed webhook call ───┘   (conditions on        (unique rule + └─► actions ─► domain services as the rule owner
                            fresh data, quota)    occurrence)        (tasks, checklists, ideas, notification engine,
                                                                       guarded outbound fetch, integration registry)
```

- **One trigger, optional conditions, ordered actions** (`domain/definition.ts`). Pure functions validate, evaluate, fill `{{variables}}` and write the plain-language summary; the API, worker and dry run share them.
- **Draft vs published**: editing changes `automation_rules.draft`; publishing writes an immutable `automation_rule_versions` row; runs record their version.
- **Runs** are rows, unique per rule and occurrence (event id, schedule slot, task + day, webhook delivery id). Duplicate deliveries and replays create nothing.
- **Steps** never repeat once SUCCEEDED. A step that may or may not have happened (worker died mid-action, action timeout, webhook timeout or dropped connection) becomes UNKNOWN and needs a person: "it did not happen: retry" or "it happened: mark done".
- **Loops**: a rule ignores events its own runs caused and anything further down a chain it started (`_ruleChain` stamped by `events/automation-origin.context.ts`); chains stop at depth 3.
- **Platform policy** (`AutomationPolicyService`, one system setting): kill switch, trigger/action availability, retries, workspace hourly runs, per-recipient hourly messages, recipients per action, retention.

## 2. Routes and navigation

Web: `/automations` (My rules · Examples · Run history with Insights), `/automations/new`, `/automations/{ruleId}` (`?test=1` opens the dry run), `/super-admin/automations`. Sidebar item "Automations" (module `automation`, permission `automation.read`).

API (`/api/v1`):

| Method | Path | Permission |
|---|---|---|
| GET | `/workspaces/{ws}/automations/catalog`, `/examples` | signed in |
| GET | `…/options`, `…/usage`, `…/credentials` | `automation.read` |
| GET/POST | `…/` list, create | read / create |
| GET/PATCH | `…/{ruleId}` | read / edit |
| GET | `…/{ruleId}/versions`, `…/{ruleId}/webhook` | read |
| POST | `…/{ruleId}/webhook` (create or rotate secret, shown once) | edit |
| POST | `…/{ruleId}/publish`, `/activate`, `/pause` | activate |
| POST | `…/{ruleId}/duplicate` | create |
| POST | `…/{ruleId}/test` (dry run, stored as TEST run) | test |
| POST/DELETE | `…/{ruleId}/archive`, `/restore`, DELETE `…/{ruleId}` | delete |
| GET | `…/runs` (rule, status, trigger, action, mode, dates, id), `…/runs/{runId}`, `…/analytics` | history |
| POST | `…/runs/{runId}/steps/{index}/resolve` (RETRY / DONE, `confirmed` for UNKNOWN) | activate |
| POST/DELETE | `…/credentials`, `…/credentials/{id}` | messaging |
| GET | `…/audience/teams/{teamId}` | messaging |
| POST | `/webhooks/automations/{hookId}` (public, HMAC-signed) | signature |
| GET, PUT, POST | `/platform/automations`, `/policy`, `/retention/run` | platform `automations.read` / `automations.manage` |

## 3. Database

| Migration | Change |
|---|---|
| `20270110000000_remove_automations` | Dropped the previous engine's 13 tables (DEC-300) |
| `20270111000000_automation_quick_rules` | `automation_rules`, `automation_rule_versions`, `automation_runs`, `automation_run_steps` |
| `20270112000000_automation_studio_part2` | `automation_runs.version_id` nullable (test runs of drafts); `automation_webhooks` (sealed signing secret); `automation_credentials` (sealed values) |

All additive after DEC-300. Usage counts use the existing `usage_counters` (`automation_runs`, monthly).

## 4. Catalog

**Available triggers**: task created / assigned / status changed / completed / priority changed / due date changed / overdue (sweep) / due soon (sweep); idea created / moved / turned into a task; approval requested / approved / rejected; schedule (once, daily, weekly, monthly); incoming webhook (declared fields).
**Available actions**: create task, create subtask, change status, change priority, assign, change due date, add comment, add checklist, create idea; send notification (in-app, optional push, priority, link); send email (workspace SMTP only); send WhatsApp template (workspace WhatsApp Cloud number only, approved templates, mapped values with fallbacks); call a webhook (HTTPS, credential, headers, JSON body, response value); wait; stop. Integrations add more through `domain/registry.ts`.
**Recipients**: task assignees, task creator, department manager, project manager, idea author, approval requester, current approvers, rule owner, specific people, a whole team (messaging permission, audience preview, capped). Only active members of the workspace; nobody is added as a fallback.
**Unavailable (listed, locked, with reason)**: CRM contact/tag/segment/lead triggers and actions; WhatsApp inbox (message received, conversation started/assigned/resolved, delivery failed, keyword) and conversation actions; commerce order/payment/cart triggers. These belong to IntellixAPI; the registry contract is how they would arrive.

## 5. Integrations

- **Registry contract** (`registerIntegration({ integration, triggers, actions })`): keys must start with `<integration>.`; triggers name the domain events that start them; actions bring their parameter schema (rendered by the generic editor), required permissions, an executor `(ctx) => { output }` and whether repeating is safe.
- **Outgoing webhooks** use the Integrations Hub `guardedFetch`: public addresses only after DNS resolution (private, loopback, link-local and metadata ranges refused), no redirects, no credentials in URLs, 10 s timeout, 256 KB response cap. Values go into the JSON body as JSON (escaped). Each call carries `Idempotency-Key`. Five failures in a row open a 15-minute circuit for that host.
- **Incoming webhooks**: `X-Intellix-Timestamp` (±5 min), `X-Intellix-Signature: sha256=HMAC(secret, timestamp + "." + body)`, optional `X-Intellix-Delivery` (dedupe), 64 KB limit, declared-field validation (422), 60 calls/min per rule plus per-address throttling. Unknown, disabled or switched-off endpoints all answer 404.
- **Messaging** goes through the notification engine with `platformChargeAllowed: false`: email only via the workspace SMTP connection, WhatsApp only via its own WhatsApp Cloud connection (DEC-215, AUTO-BLK-001). The sender is checked at publish, activation and every send; a changed, disconnected or failing sender stops the action with the reason. WhatsApp receipts only move forward (`receiptAdvances`).

## 6. Permissions

Workspace: `automation.read`, `.create`, `.edit`, `.test`, `.activate`, `.history`, `.delete`, `.messaging` (all granted to workspace Admin and Owner by default; team-access section "Automations"). Platform: `automations.read`, `automations.manage` (Technical Administrator role).

## 7. Billing and limits

Plan limits (empty = unlimited, 0 = not allowed), configured per plan by Super Admin:
`automations_max`, `automations_active_max`, `automation_runs` (monthly, reserved atomically before a run is queued), `automation_actions_max`, `automation_premium` (webhooks and integrations), `automation_condition_groups`. No prices are defined in code. Automation runs themselves are not charged; messages are billed by the notification engine, which for automations never charges the platform wallet (workspace-owned channels). Dry runs never reach any billing boundary (`runSimulated`).

## 8. Deployment and rollback

Deploy (needs owner approval): push the branch, merge to the deploy branch, `infrastructure/deploy/deploy-backend.sh` (backs up the database, runs `prisma migrate deploy`), then promote the web build.
Rollback: redeploy the previous backend commit (the Part 1/2 tables are additive and unused by older code); to stop all automations at once, switch off "Automations run on this platform" in Super Admin → Automations. Never drop the new tables without the owner.
