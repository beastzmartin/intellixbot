# Automation Studio — Part 2: durable runtime and financially safe execution

Status: **IMPLEMENTED**, 2026-12-05, branch `feat/automation-studio-runtime` (worktree `/Users/muzammil/Documents/tms-automation-runtime`, from `fc896fd`). Builds on `AUTOMATION_STUDIO_FOUNDATION.md` (Part 1).

The Central Wallet contract used here is **PROPOSED** (DEC-230): no approved Central Wallet Architecture exists, so the owner chose (2026-12-05) to extend the existing workspace wallet with holds, for review.

## 1. What was traced (this branch)

| Piece | Real name on this branch | Use |
| :--- | :--- | :--- |
| Rule dispatcher (classic) | `AutomationsService.handleDomainEvent` / `executeAction` | Unchanged for `engine = LEGACY`; new public `runStudioAction` lets the Studio worker run the same task actions with the same checks |
| Outbox | `OutboxService.recordEvent` / `subscribe('*')` (in-process, claim + retry per handler) | `AutomationRuntimeService.onDomainEvent` is a second `*` handler; it throws on DB errors so the outbox retries it |
| Scheduler / queue / workers | none existed for automations | New: PostgreSQL-backed claims (`FOR UPDATE SKIP LOCKED`), 1 s worker loop per process (`AUTOMATION_WORKER_ENABLED=false` disables; off when `NODE_ENV=test`) |
| Permission evaluator | `AuthorizationService.can/assertPermission`, `assertActiveWorkspacePrincipal` | Rechecked on every dispatch, wake and retry |
| Entitlements | `EntitlementsService.forWorkspace`, plan `limits` | Module/access checks; included allowance per meter |
| Billing | `WalletsService` (ledger), `MeteringService` (usage, notices), `usage_rates` (price) | Extended by `CentralWalletService` (holds); `MeteringService.notifyOwner` for funds notices |
| Business time | `approvals/engine/business-time.ts` (`addMinutes`), `timezone-date.util.ts` | Delays in business hours, calendar operators, schedules |
| Secrets | `SecretBoxService` (AES-256-GCM, exported by the global `AuthModule`) | Webhook endpoint secrets |
| Raw body | `main.ts` keeps `req.rawBody` for URLs containing `/webhooks/` | Webhook HMAC over the exact bytes |
| Test harness | `test/fixtures/hierarchy-rbac.fixture.ts` (PG app, 13 actors) | Runtime E2E |

## 2. Data (migration `20261230000000_automation_runtime_wallet_holds`, additive)

- `automation_runs` — one logical run of a **pinned** `version_id`; `execution_key` unique; `status` (execution) and `billing_status` (money) are separate; `envelope` (Part 1 v1), `context` (trigger variables, event data, sub-workflow depth); `deadline_at`, `paused_at`, `cancel_requested_at`; `parent_run_id/parent_step_id` for sub-workflows.
- `automation_step_runs` — one row per node and iteration (`run_id, node_id, iteration_key` unique); `operation_key` unique (idempotency identity); claim columns (`claimed_by`, `claim_expires_at`), `due_at`, wait columns (`wait_kind`, `wait_key`, `wait_since`, `wait_deadline_at`, `satisfied_by_event_id`), `taken_port`, `provider_dispatched_at` (checkpoint before any external call), billing (`billing_state`, `hold_reference`, `receipt`).
- `automation_step_attempts` — `(step_run_id, attempt_no)` unique; outcome, redacted error, provider operation id, financial reference.
- `automation_event_inbox` — every event seen (event id primary key) with match keys, so a wait registered after its event still finds it.
- `automation_schedules`, `automation_webhook_endpoints` (sealed secret), `automation_webhook_deliveries` (`endpoint_id, delivery_id` unique).
- `wallet_holds` (reference unique; CHECKs: amounts ≥ 0, committed ≤ held, refunded ≤ committed, status set) and `wallet_spend_controls` (pause, monthly budget per scope).
- Rollback: `backend/prisma/rollbacks/20261230000000_automation_runtime_wallet_holds.down.sql` (only with no HELD or unrefunded holds).

All raw SQL passes timestamps as ISO text cast to `timestamp` (`utc()`); the database session zone is not UTC (`Asia/Kolkata` locally) and a JS `Date` parameter would be shifted by it (found and fixed during this part).

## 3. State transitions

Run (`status`): `RUNNING → WAITING ⇄ RUNNING → PAUSED ⇄ RUNNING → SUCCEEDED | FAILED | CANCELLED | EXPIRED`. `QUEUE_LIMIT` runs are created `FAILED` (visible, never executed). Decided in `advance()` under a run row lock: all steps terminal → SUCCEEDED (FAILED if any FAILED/DEAD_LETTER); any HELD → PAUSED; only WAITING open → WAITING.

Step: `PENDING → READY → RUNNING → SUCCEEDED | SKIPPED | FAILED | DEAD_LETTER | CANCELLED`, with `RUNNING → WAITING → SUCCEEDED` (delay wake, event, approval, sub-workflow, timeout), `RUNNING → HELD → READY` (funds resume, review resolved), `RUNNING → READY` (retry with backoff; expired lease). Every transition is a conditional update on the expected status.

Graph: a PENDING node becomes READY when every incoming edge's source is terminal and at least one edge was taken (source SUCCEEDED/SKIPPED and `taken_port` = edge port); otherwise SKIPPED (dead path). This gives branches, parallel fan-out (≤ 10 edges per node) and joins (wait for all inputs) without special nodes. STOP_ON_FAILURE cancels open steps (`RUN_FAILED`); retrying a dead-lettered step restores them.

Billing per step (`billing_state`): `NONE | FREE | INCLUDED | HELD → COMMITTED | RELEASED | REVIEW`; run `billing_status` = REVIEW if any step REVIEW, OPEN if any HELD, SETTLED if any COMMITTED/INCLUDED, else NONE. Cancelling a run never touches a step whose provider may have acted: its billing goes to REVIEW and its hold stays (extended 90 days) until resolved.

## 4. Triggers and steps

| Capability @1 | Behaviour |
| :--- | :--- |
| `tasks.trigger.*` (Part 1) | Event runs for `STUDIO_V1` rules; key `sha256(versionId:eventId)` |
| `automations.trigger.manual` | `POST /automations/:id/runs`; the person starting it is the actor; `idempotencyKey` → same run |
| `automations.trigger.schedule` | ONCE or RECURRING (MINUTE ≥ 5, HOUR, DAY, WEEK, MONTH) in a time zone; DST: skipped local time fires after the gap, repeated local time fires once (first); missed fires coalesce; key `sha256(versionId:schedule:<id>:<plannedTime>)` |
| `automations.trigger.webhook` | `POST /automations/webhooks/:endpointId`, headers `x-intellix-timestamp` (±300 s), `x-intellix-delivery` (unique), `x-intellix-signature: v1=hex(HMAC-SHA256(secret, ts + "." + rawBody))`; payload validated against the trigger's `payloadSchema` (unknown fields dropped, ≤ 64 KB) |
| `core.condition.expression` | Declarative AND/OR/NOT tree; paths `task.*`, `task.customFields.<id>`, `event.type`, `event.data.*`, `trigger.*`, `nodes.<id>.<out>`, `now`; operators incl. CHANGED / CHANGED_FROM / CHANGED_TO (previous values from the event: `previousX`, `oldX`, `previous.x`), IS_WITHIN_BUSINESS_HOURS, IS_WORKING_DAY, IS_HOLIDAY. Missing values: equal only to null; ordering/IN/CONTAINS/calendar false; NOT_EQUALS/NOT_IN/NOT_CONTAINS true. ≤ 6 deep, ≤ 50 leaves |
| `flow.delay` | seconds (optionally business hours) or `until`; persisted as WAITING with `due_at` |
| `flow.wait_for_event` / `flow.wait_for_approval` | Persisted wait on `workspace|event|resourceType|resourceId` (approval: `approval.approved/rejected` with `data.taskId`); ports `next`, `rejected`, `timeout`; no timeout path → `WAIT_TIMEOUT` failure. Escalation = the `timeout` path (e.g. notify a manager) |
| `flow.subworkflow` | Pinned `{ruleId, version}` of a Studio rule with a manual trigger; depth ≤ 3; parent waits; `failed` port |
| Classic task actions (Part 1 descriptors) | Executed through `AutomationsService.runStudioAction`; status/priority/department are idempotent re-sends, assign/comment/notify are not |

Bounds: chain depth 5 (events from automation actions carry it), fan-out 10, ≤ 1000 active runs per workspace and 200 per rule, run deadline 7 days (waits never exceed it), delays ≤ 30 days, 1–10 attempts per step, backoff `min(300 s, 2 s · 2^(n-1)) × [0.5, 1)`, claim lease 60 s, paused runs expire after 7 days.

## 5. Callable contracts (Part 3 builds on these)

Service (`AutomationRuntimeService`): `startRun(StartRunInput) → {run, created}` (idempotent by `executionKey`), `onDomainEvent(DomainEvent)`, `tick(workerId) → TickReport`, `claim`, `executeStep`, `recoverExpiredClaims`, `cancelRun`, `resumeRun`, `retryStep`, `resolveStep`, `getRun`, `listRuns`, `calendar`, `taskVariables`, `syntheticEnvelope`.
Service (`AutomationStudioService`): `createStudioRule`, `saveDraft` (CAS on `draftRevision`), `publish` (CAS on `activeVersion`, PUBLISH validation + fan-out + sub-workflow pins), `cutover` (LEGACY → STUDIO_V1, DEC-214), `startManual`, `issueWebhookEndpoint`, `receiveWebhook`, `sign`.
Executors: `AutomationExecutorRegistry.register(key, version, StepExecutor)`; `StepExecutor { execute(ctx), lookupOutcome?(ctx), idempotentRetry, quantity?(ctx) }`; throw `StepFailure(code, msg, retryable, incurredQuantity)` for definite failures and `OutcomeUnknownError` when the provider may have acted.

HTTP (all under `/api/v1`, JWT except the webhook):

| Method | Path | Permission |
| :--- | :--- | :--- |
| POST | `/workspaces/{ws}/automations/studio` | automation.manage |
| PUT | `/automations/{id}/draft` | automation.manage |
| POST | `/automations/{id}/publish`, `/cutover`, `/webhook-endpoint`, `/runs` | automation.manage |
| GET | `/workspaces/{ws}/automation-runs`, `/automation-runs/{runId}` | automation.read |
| POST | `/automation-runs/{runId}/cancel`, `/resume`, `/steps/{stepId}/retry` | automation.manage |
| POST | `/automation-runs/{runId}/steps/{stepId}/resolve` | automation.manage + billing.manage |
| GET / PUT | `/workspaces/{ws}/billing/automation-spend` | billing.view / billing.manage |
| POST | `/automations/webhooks/{endpointId}` | HMAC signature |

Run projection: `{ id, ruleId, versionId, triggerKind, resource, principalId, execution: {status, pausedReason, failureCode, …}, billing: {status}, steps: [{ status, takenPort, heldReason, attempts[], operationKey, billing: {state, holdReference, receipt}, output }] }`.

## 6. Money: Central Wallet contract (PROPOSED, DEC-230)

`CentralWalletService` (saas core) is the only financial authority: `quote(ws, meter, qty, now)` → FREE (no active `usage_rates` row) | INCLUDED (plan LIMIT for the meter with allowance left this month) | CHARGEABLE (`ceil(qty × amount / unitSize)` minor units); `consumeIncluded` (atomic conditional counter update, idempotent by `incl:<operationKey>`); `reserve(ws, {reference, quote, scope, expiresAt})` → HELD | DUPLICATE | INSUFFICIENT_FUNDS | BUDGET_EXCEEDED | SPEND_PAUSED | CURRENCY_MISMATCH — all checks and the insert under the workspace wallet row locks (`WalletsService.lockAll`), available = balances − active holds; `commit(reference, actualQty)` debits ≤ held through `WalletsService.debit` (PROMO → PREPAID → CASH, references `hold:<ref>:<KIND>`); `release`; `refund(reference, amount, refundKey, reason)` (newest money first, ≤ committed, idempotent by key); `expireHolds`; `extendHold` (review); `recordUsage` (usage only, never charges); `getControl/setControl`; `reconcile` (balance vs ledger, hold debits/refunds vs ledger, stale holds).

Runtime boundary (`AutomationRuntimeService.prepareCharge/succeed/definiteFailure`): permission, entitlement and capability state are rechecked first; quote at **dispatch** (a price change while delayed applies); INCLUDED → consumed atomically; CHARGEABLE → reserve `hold reference = <operationKey>#<n>` (n increases only after a release); checkpoint `provider_dispatched_at`; dispatch with the operation key as provider idempotency key; success → commit actual usage, record usage; definite failure → commit incurred units or release; unknown → lookup, idempotent re-send, or HELD for review (hold kept). Insufficient funds / budget / pause → node policy `PAUSE` (default; run PAUSED, admins told once per day and reason), `BLOCK`, `SKIP` (optional steps only), `FALLBACK` (`fallback` port). Resume rechecks authority, pause, and funds.

Idempotency scope: `operation_key = <runId>:<nodeId>:<iterationKey>` = one logical billable operation; stable across retries, restarts and workers. Different recipients or fan-out items get different nodes or iteration keys; intentional repetition is a new run.

Receipt mapping (step `receipt` ↔ central records): `{kind: FREE|INCLUDED|CHARGEABLE, meterKey, quantity}`; INCLUDED → `usage_records.reference = incl:<operationKey>`; CHARGEABLE → `wallet_holds.reference = holdReference` (metadata `runId, stepId, nodeId, ruleId, operationKey, priceVersion`), debits `wallet_transactions.reference = hold:<holdReference>:<KIND>`, refunds `refund:<refundKey>:<KIND>`, usage `usage_records.reference = use:<operationKey>`.

Paid capabilities need a **verified chargeability policy** for their meter in the registry. No production capability registers one yet: provider metering is Part 6, so AI and WhatsApp steps stay unavailable (`BILLING_CONTRACT_MISSING`). The E2E registers sandbox policies and providers only.

## 7. Verification (2026-12-05)

| Command (from `backend/` unless stated) | Exit | Result |
| :--- | :--- | :--- |
| `npx prisma validate` / `migrate deploy` on fresh `task_management_automation_rt_test` and `task_management_automation_test` | 0 | all migrations incl. `20261230000000_automation_runtime_wallet_holds` |
| `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p tsconfig.json` | 0 | 0 errors |
| `npx tsc -p tsconfig.build.json --outDir <scratch>` | 0 | build compiles |
| `npx eslint` on every changed/new backend file | 0 | 0 problems on changed lines (older automation controller/DTO/service files keep their pre-existing findings) |
| unit + integration (`-w 2`, 6 GB heap) | 0 | **69/69 suites, 643/643** (new `automation-runtime-units.spec.ts` 12/12) |
| `test/e2e/automation-runtime-postgres.e2e-spec.ts` (PG 16, two worker ids, controlled clock, sandbox provider) | 0 | **15/15** |
| PG regression: Part 1 foundation, migration rehearsal (now incl. Part 2 migration), prompt4, team-access, cross-tenant-security, saas-platform | 0 | **8/8, 3/3, 3/3, 14/14, 11/11, 56/56** |
| `npm run openapi:export` | 0 | +14 paths, +7 schemas, no existing path changed |
| mobile `npm run generate:api && npm run check:api-drift`, `npx tsc --noEmit` | 0 | OK, 0 errors |

E2E coverage: event replay (sequential, concurrent, duplicate inbox), two workers racing one step, restart during a wait on the pinned version, crash after claim before the provider call, lost acknowledgement and a worker that died mid-call (reconciled, no re-send, zombie worker cannot double-charge), unknown outcome held for review and resolved, two chargeable runs vs funds for one and vs budget for one, free, included, quota reset next month, rounding (hold 5 / settle 3), partial failure with incurred cost, release, refunds (idempotent, capped), price change and role change while delayed, cancellation (waiting; after provider call keeps billing in review), spending pause and resume, BLOCK / FALLBACK / SKIP, retry with backoff → dead letter → recovery, paused-run expiry after 7 days, branch + parallel join + event wait registered after its event + approval wait + timeout escalation + pinned sub-workflow, schedules once across workers with coalesced missed fires, webhook authenticity / freshness / replay / schema, RBAC and tenant isolation on run commands, draft compare-and-set, final ledger totals = settled holds, run ↔ hold references, reconciliation clean and detecting a balance changed outside the ledger.

Not run: two OS processes (two worker ids in one process instead), Redis, real providers (none exist for paid steps; Part 6), browser/device UI (no UI in this part).

## 8. Handoff to Part 3

- Migration status: `20261230000000_automation_runtime_wallet_holds` applied only to the disposable `task_management_automation_rt_test`; not applied to `task_management_dev`.
- Safe fixtures: `test/e2e/automation-runtime-postgres.e2e-spec.ts` (`SandboxProvider`, sandbox capabilities `test.action.sandbox_sms|sandbox_blind|sandbox_wa`, sandbox policies `test.sandbox.sms|wa`, controlled clock via `AUTOMATION_CLOCK`, two worker ids). Test funds are adjustment entries in the test database only.
- Blocked: approval of DEC-230 (owner); real provider metering and chargeability policies (Part 6); AI/WhatsApp paid steps.
- Open: see `.ai/KNOWN_ISSUES.md` §60.
