# Automation Studio — Part 01 Handoff (Quick Rules)

Status: **built and verified locally, not deployed** (Part 1 brief: "Do not deploy to production"). Decision record: DEC-301. Branch `feat/automation-studio-redesign`.

## 1. What Part 1 is

A When → If → Then rule builder for Intellix.Bot. One trigger, optional conditions, ordered actions, a few safe settings. No canvas.
The previous automations module was removed the same day (DEC-300, owner decision, tables dropped after a backup). Part 1 is a new, smaller engine, not a restore. No legacy rules exist to convert: production held one rule, which was dropped with DEC-300.

## 2. Inventory (audit, 2026-12-07)

| Area | State | Notes |
|---|---|---|
| Previous automation module and tables | **Removed** (DEC-300) | Production had 1 rule and 0 runs; backup `/opt/intellixbot/backups/pre-deploy-20261207T162344Z.sql.gz` |
| Trigger, condition and action registries | **Missing → built** | `backend/src/modules/automations/domain/catalog.ts` |
| Event producers | **Reused** | Outbox `subscribe('*')`: `task.*`, `idea.changed`, `approval.*` |
| Loop protection | **Reused** | `events/automation-origin.context.ts` stamps `_originRuleId`, `_chainDepth` on events recorded during an action |
| Side-effect guard for tests | **Reused** | `common/simulation/simulation-guard.ts` (`runSimulated`) |
| Background workers / queues | **No queue system in this codebase** | Runs are rows in `automation_runs`; a polling worker claims them with `FOR UPDATE SKIP LOCKED`. No Redis/BullMQ added. |
| Tasks, checklists, comments, ideas | **Reused** | Actions call `TasksService`, `ChecklistsService`, `IdeasService` as the rule owner |
| Notifications | **Reused** | `NotificationEngineService.dispatch` with event `automation.message` (in-app only in Part 1) |
| Workspace, roles, permissions | **Reused** | 8 new permission keys, `automation` workspace module |
| Plans and billing | **Reused for module gating only** | Catalog module `automation`; limits and metering are Part 2 |
| Audit | **Reused** | `automation.created/updated/published/activated/paused/archived/restored/deleted/duplicated` |
| CRM, contacts, WhatsApp conversations, templates, commerce | **Not in Intellix.Bot** | Listed in the catalog as UNAVAILABLE with the reason; they belong to IntellixAPI |
| Intellix.Bot bridge, IH-01, Part 5A | **Not found in this repo** | Part 5A lives on `feat/notifications-5a` (unmerged) |
| Incoming / outgoing webhooks, Integration Hub actions | **Blocked for Part 1** | Listed as UNAVAILABLE ("Planned for Part 2") |
| Email / WhatsApp notification actions | **Blocked for Part 1** | Listed as UNAVAILABLE ("Planned for Part 2") |

## 3. Architecture decisions

1. **Definition** (`domain/definition.ts`): `{ trigger: { key, config }, conditions: { match: ALL|ANY, items: (leaf | one-level group)[] }, actions: [{ id, key, config }], settings }`. Pure functions validate, evaluate, fill `{{variables}}` and write the plain-language summary; the API, the worker and the dry run share them.
2. **Fresh data, not payloads.** An event only says which record changed. Conditions and actions read the task, idea or approval from the database, filtered by the rule's workspace. Private ideas never start rules.
3. **Draft vs published.** Editing saves `automation_rules.draft` (optimistic `draftRevision`). Publishing validates, re-checks the publisher's permissions for every action, and writes an immutable `automation_rule_versions` row. Runs record the version they used. A rule that is on keeps running its published version until the draft is published.
4. **New rules are off.** States: DRAFT → (publish) PAUSED or ACTIVE ↔ PAUSED; ERROR; ARCHIVED. Publishing and turning on make the publisher the rule owner, whose permissions every action re-checks at run time.
5. **Runs.** One row per rule and occurrence (`UNIQUE(rule_id, dedupe_key)`: event id, schedule slot, or task + day), so duplicate deliveries and replays create nothing. Skipped runs are kept with the reason (conditions, cooldown, limits).
6. **Worker.** Claims due runs (`QUEUED`/`WAITING` past `wake_at`, or `RUNNING` with an expired lease) with `FOR UPDATE SKIP LOCKED`. Steps run in order. `SUCCEEDED` steps are never repeated. Temporary errors retry with backoff (`maxRetries` 0–5). A permanent error stops the run (or continues, if the rule says so). A step left `RUNNING` by a dead worker, or one that timed out (30 s), becomes `UNKNOWN` unless the action is safe to repeat (task create and subtask use `idempotencyKey`; notifications use an occurrence key; status, priority, due date and assign are idempotent).
7. **Waits and delays.** `flow.wait` and `settings.delayMinutes` persist `wake_at`. On resume, the rule must still be ACTIVE and the record must still exist; pausing or archiving cancels queued and waiting runs without undoing finished actions.
8. **Loops.** A rule never reacts to events its own runs caused (`_originRuleId`); chains stop at depth 3.
9. **Sweeps.** Every minute under a database lease: schedules due (`next_fire_at`; missed slots are not replayed). Every 15 minutes: `task.overdue` and `task.due_soon`, at most once per task per day (overdue) or per due date (due soon).
10. **Dry run.** `POST …/test` evaluates the same conditions, permission checks and templates against sample values, JSON or a real record (read only), inside `runSimulated`, so any outbox, notification or wallet boundary throws. Nothing is stored.

## 4. Database changes

- `20270110000000_remove_automations` (DEC-300): drops the 13 old `automation_*` tables. Already on production.
- `20270111000000_automation_quick_rules` (new, additive): `automation_rules`, `automation_rule_versions`, `automation_runs`, `automation_run_steps`; FK to `workspaces` with cascade. No existing table is changed.

## 5. API (all under `/api/v1/workspaces/{workspaceId}/automations`, JWT, permission-checked in the service)

| Method | Path | Permission |
|---|---|---|
| GET | `/catalog`, `/examples` | signed in |
| GET | `/options` | `automation.read` |
| GET | `/` (search, status, module, sort) | `automation.read` |
| POST | `/` (name, description, definition or exampleId) | `automation.create` |
| GET | `/{ruleId}`, `/{ruleId}/versions` | `automation.read` |
| PATCH | `/{ruleId}` (expectedRevision) | `automation.edit` |
| POST | `/{ruleId}/publish` (activate?), `/activate`, `/pause` | `automation.activate` |
| POST | `/{ruleId}/duplicate` | `automation.create` |
| POST | `/{ruleId}/test` | `automation.test` |
| POST | `/{ruleId}/archive`, `/restore`; DELETE `/{ruleId}` (only rules that never ran) | `automation.delete` |
| GET | `/runs` (ruleId, status, triggerKey, from, to, runId, page), `/runs/{runId}` | `automation.history` |

`automation.messaging` is required to notify anyone other than the rule owner. Publish errors return HTTP 400 with `error.fieldIssues: [{ path, message, severity }]`.

## 6. Catalog

**Triggers (available):** task created, task assigned, task status changed, task completed, task priority changed, task due date changed, task overdue (sweep), task due soon (sweep, hours), idea created, idea moved, idea turned into a task, approval requested, approval approved, approval rejected, schedule (once / daily / weekly / monthly in a time zone).
**Triggers (unavailable, shown locked):** incoming webhook, integration event (Part 2); CRM contact, tag, segment and lead events; WhatsApp message, conversation, delivery and keyword events; commerce order, payment and cart events (IntellixAPI).
**Actions (available):** create task, create subtask, change status, change priority, assign task (add or replace), change due date, add comment, add checklist, create idea, send in-app notification (task assignees, task creator, department manager, idea author, approval requester, rule owner, specific people), wait, stop.
**Actions (unavailable, shown locked):** email, WhatsApp notification, outgoing webhook, integration action (Part 2); WhatsApp template, session message and conversation assignment, CRM contact, tag, agent and lead actions (IntellixAPI).
**Operators by type:** text (is, is not, contains, does not contain, starts with, ends with, empty, not empty, any of, none of); number (is, is not, greater, less, between, empty); date (before, after, between, within next / last N days, empty; "Today" as a value); enum and people (is, is not, any of, none of, empty); people lists (contains, does not contain, empty); yes/no; "has changed" on change-tracked fields of event triggers.

## 7. Web

`/automations` (My rules · Examples · Run history), `/automations/new`, `/automations/{ruleId}` (focused editor page; `?test=1` opens the test panel). Files: `web-frontend/src/components/automations/{RulesTab,ExamplesTab,RunHistoryTab,RuleEditor,editor-parts,shared}.tsx`, `src/lib/automations/quick-rules.ts`, `src/lib/api/automations.api.ts`. Nav entry, route access and the `automation` module are restored.

## 8. Test results (2026-12-07, local only)

| Check | Result |
|---|---|
| Backend `tsc --noEmit` (src + tests) | 0 errors |
| Backend unit (`jest -i --testPathPattern=test/unit`) | 68/69 suites, 685/686 tests. New `automation-quick-rules.spec.ts` 31/31. The one failure is `multi-workspace-rbac-hr.spec.ts` (leave overlap checked before scope), pre-existing and unrelated (QR-005) |
| Web `tsc` / `npm test` / `next build` | 0 errors / 211/211 (new `automation-quick-rules.test.ts`) / build passes |
| Mobile `tsc`, part8 contract suite, permission drift | 0 errors, 77/77, 306 keys match |
| Migrations on the disposable test DB | `20270110` and `20270111` applied; `migrate diff` shows no automation drift |
| API scenarios on the local stack (built API + test DB, test OTP) | 20/20: cross-workspace rule access 403; no access to another workspace 403; anonymous 401; publish with a non-member recipient 400 with field issues; example → draft that is off; publish + turn on; a real task triggers the rule, the run succeeds and the checklist exists on the task; run detail has version, conditions, steps; a rule that is off never runs; a waiting run waits; pausing cancels it with nothing after the wait run; a delayed run stays queued until its delay; durations never negative; editing a live rule keeps the published version; stale revision 409; republish creates version 2 |
| Browser (built web :3105) | Test A (example → edit priority → save → reload → values persist); Test B (dry run: High plans 1 action; Medium is skipped with "Priority was Medium, but the rule requires High"); publish errors shown inline; leave-without-saving guard; trigger picker by keyboard (type, Enter); changing to an idea trigger keeps the task condition and warns; phone 375 px and tablet 768 px with no horizontal overflow; run history and run timeline panel |

**Bugs found and fixed during verification:** the worker used Postgres `NOW()` against `timestamp without time zone` columns, so on a non-UTC database delayed runs would wake early and durations were negative (now UTC values from the app); the rule editor overflowed on phones (fieldset min-width); condition rows were cramped on tablets with the sidebar; dialogs I added had no body padding; several summaries and explanations read awkwardly.

**Not tested:** WhatsApp and email actions, webhooks and integration events (not built in Part 1); worker restart mid-action and duplicate event delivery were tested in unit tests with a fake store, not against Postgres; the PostgreSQL e2e suites (`test/e2e`) were not run.

### Screenshots (local build, test data)

My rules `automation-studio-part01/01-my-rules.jpg` · editor `02-editor.jpg` · run timeline `03-run-timeline.jpg` · editor on a phone (375 px) `04-editor-phone.jpg` · editor on a tablet with the sidebar (768 px) `05-editor-tablet.jpg`.

## 9. Known limitations (Part 1)

- No email, WhatsApp, webhook or Integration Hub actions; no incoming webhooks. All listed as locked in the catalog.
- No plan limits on rule counts or runs yet (the `automation` module gates access).
- Business-hours-only execution and per-recipient rate limits are not offered: the backend cannot enforce them yet, so they are not shown.
- Skipped runs are kept for every non-matching event; retention and pruning come in Part 2.
- Retrying a FAILED or UNKNOWN step by hand is Part 2 (Run history shows the reason).
- Mobile has no Automations screens (removed with DEC-300); the API is ready for them.

## 10. Needed for Part 2

Template and sender model for WhatsApp (IntellixAPI bridge contract), email action through the notification engine, webhook endpoints (signing, replay window, SSRF guard), Integration Hub registry contract, plan entitlements (`automations_max`, monthly runs), run retention and manual step retry, admin controls, gallery expansion.
