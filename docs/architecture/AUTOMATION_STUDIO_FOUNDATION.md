# Automation Studio — Part 1: audit, wallet compatibility and foundation

Status: **IMPLEMENTED (foundation)**, 2026-12-05. Parts 2–8 build on this document.

## 0. Reviewed revision

| Item | Value |
| :--- | :--- |
| Repository | `/Users/muzammil/Documents/Task Management System ` (folder name ends with a space) |
| Branch / commit | `feat/mobile-app` @ `e396d3544c67d6f68586e93e120c9557b0c97950` **plus the uncommitted working tree** (≈300 files from other sessions: HRMS, billing permissions, notifications V2, hierarchy Prompts 0–7, location intelligence). During this work another session added `20261228000000_hrms_payroll_compensation`. |
| Earlier automation / wallet handoff | None found. `.ai/HANDOFF.md` and `.ai/CURRENT_TASK.md` mention automations only as hierarchy Prompt 4 (HIER-015). Reconciled in §3. |
| Approved "Central Wallet Architecture" | **Not found.** Searched `docs/`, `.ai/`, `docs/decisions/*` (ADR-009–011, `DECISION_INDEX.md`), `CHANGELOG.md` and code comments for "central wallet". The only wallet material is the SaaS wallet implementation (`docs/product/SAAS_PLATFORM.md` § Wallet) and the AI credit ledger (`docs/product/AI_CONTROL_CENTER.md`). Recorded as blocker **AUTO-BLK-001**. |
| Part 5 domain list ("this pack") | Not available in the repository. The fallback list was audited: Tasks, Projects, Departments, Attendance, HRMS, Approvals, Reports, Location, Workspace, Billing. |

## 1. Evidence table

Status values: implemented, partial, duplicated, missing, unverified. "Design" rows describe approved documents, not running code.

| Capability | File and symbol | Caller | Persisted data | Test evidence | Status | Next owner |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Rule CRUD + versions | `backend/src/modules/automations/services/automations.service.ts` `createRule`/`updateRule`/`updateRuleStatus` | `AutomationsController` (`POST /workspaces/:id/automations`, `PATCH /automations/:id`, `.../activate|pause|archive`); mobile `features/automations/api/automationsApi.ts` | `automation_rules`, `automation_rule_versions` (JSON strings `trigger_config`/`condition_config`/`action_config`) | `test/unit/phase8-engines.spec.ts`, `prompt4-*.spec.ts`, new `automation-studio-foundation-postgres` | implemented (now validated + dual-written, §6) | Part 2 (builders) |
| Rule execution on events | `AutomationsService.handleDomainEvent` → `evaluateConditions` → `executeActions` → `executeAction` | `OutboxService.subscribe('*')` (in-process, after the outbox claims the event) | `automation_executions`, `automation_action_executions`, `outbox_events` (`automation.failed`) | prompt4 unit + PG E2E, new E2E (engine split, duplicate delivery, unknown action) | implemented, single in-process worker | Part 3 (worker) |
| Approval → automation | `ApprovalActionsService` `TRIGGER_AUTOMATION` → `AutomationsService.runForTask` | approval decisions (`approval-actions.service.ts:170`) | `approval_action_executions`, `automation_executions.correlation_id = approval:<id>` | `approvals.e2e-spec.ts` (not re-run here) | implemented; now limited to `engine = 'LEGACY'` | Part 3 |
| Trigger options (`fromStatus`, `toStatus`) | `TriggerConfigDto.options` | stored only | `trigger_config.options` | none | **partial — accepted, never evaluated** (AUTO-005) | Part 3 |
| Condition evaluation | `AutomationsService.evaluateConditions`/`getTaskFieldValue`/`checkOperator` | rule execution, simulation | inside version JSON | phase8 unit | implemented (task fields only) | Part 3 |
| Simulation | `AutomationsService.simulateRule` (`POST /automations/simulate`, needs a real `taskId`) | mobile `AutomationSimulateScreen`; web page (was calling a non-existent route) | none | phase8 unit | implemented backend; web fixed to call the real route (§7) | Part 2 |
| Scheduled / time triggers | — | — | — | — | **missing** for automations (no schedule trigger, no scheduled runs). Time-based work exists only in approvals (`ApprovalWorkerService`, 10 s), notifications escalation and HRMS/report schedulers. | Part 4 |
| Web automations UI | `web-frontend/src/app/automations/page.tsx`, `src/lib/api/automations.api.ts` | users | — | new `tests/unit/automation-contract.test.ts` | **was broken** (wrong routes, `trigger.type`/`actions[].type` rejected by `forbidNonWhitelisted`); client fixed, form remains basic | Part 2 |
| Mobile automations UI | `mobile-frontend/src/features/automations/*` (list, detail, executions, simulate, `WorkflowNodeGraph`) | users | — | mobile Part 8 tests, new `automation-capabilities.test.ts` | implemented read/status/simulate; no create | Part 2 |
| Approval workflow graph | `backend/src/modules/approvals/engine/definition.ts` (`Graph`, `GraphNode`, `GraphEdge`, `Issue`, `validateGraph`) | approvals builder (`web components/approvals/WorkflowCanvas.tsx`) | `approval_workflows.definition` (draft), `approval_workflow_versions` (immutable) | `approval-engine.spec.ts` | implemented; **reused** as the base shape (§4) | — |
| Notification rules | `notifications/services/notification-rule.service.ts` (`evaluateRulesForEvent`) | notification engine | `notification_rules`, escalation policies/states | notification suites | implemented; **duplicated** rule concept (event + conditions → delivery) | Part 5 decides absorb vs. capability |
| Outbox | `events/services/outbox.service.ts` `recordEvent`/`dispatchStandaloneNow`/`executePendingBatch` | every domain write | `outbox_events` (PENDING→PROCESSING→PUBLISHED/FAILED/DEAD_LETTER, per-handler completion indices) | `prompt3-*` | implemented | — |
| Capability registry | new `automations/foundation/capability-registry.ts` `AutomationCapabilityRegistry` | `AutomationFoundationService`, `AutomationsService`, `AiAutomationCapabilitiesRegistrar` | in memory (rebuilt from code at boot) | new unit 23/23, PG E2E | implemented | Parts 2–5 register more |
| Workflow definition v1 | new `automations/foundation/workflow-definition.ts`, `legacy-adapter.ts`, `definition-validator.ts` | foundation service, legacy create/update | `automation_rule_versions.definition/schema_version/definition_hash`, `automation_rules.draft_*` | unit + rehearsal | implemented | Part 2 |
| Event envelope | new `automations/foundation/automation-event-envelope.ts` `toAutomationEnvelope` | (Part 3 worker) | — | unit | implemented, not yet consumed | Part 3 |
| Entitlements | `saas/core/entitlements.service.ts` `forWorkspace`, `assertCapacity('automations_max')`; catalog `automation` module, `automation_runs` monthly limit | automations service | `workspace_subscriptions`, `plan_entitlements` | modular billing suites | implemented | — |
| Metering (`automation_runs`) | `saas/core/metering.service.ts` `blockedReason` / `record` | `AutomationsService.executeActions` | `usage_records` (unique `reference`), `usage_counters`, wallet debit via `WalletsService.charge` when a `usage_rates` row is active | saas-platform E2E | implemented; **post-hoc charge** (§2) | AUTO-BLK-001 |
| Workspace wallet | `saas/core/wallets.service.ts` `credit`/`debit`/`charge`/`available` | billing (recharge, refunds), commerce admin adjust, metering | `wallets` (CASH/PREPAID/PROMO, `balance_minor` Int, CHECK ≥ 0), `wallet_transactions` (unique `reference`) | saas-platform E2E | implemented | AUTO-BLK-001 |
| AI credit ledger | `ai/management/ai-credits.service.ts`, `ai-billing.service.ts`, `ai/services/ai-ledger.service.ts` | AI engine | `ai_credit_accounts` (BigInt USD nanos buckets), `ai_credit_entries` (`refund_of`, `idempotency_key`) | AI billing suites | implemented; **duplicated ledger** (separate units and currency) | AUTO-BLK-001 |
| RBAC | `rbac/constants/permissions.constant.ts` `AUTOMATION_READ`/`AUTOMATION_MANAGE`; `getModuleForPermissionKey('automation.*') = 'automation'` | all automation endpoints | role permissions | existing RBAC suites + new E2E role matrix | implemented | — |
| Hierarchy / assignment | `tasks/services/task-write-policy.helper.ts` (`assertActiveWorkspacePrincipal`, `assertCanAssignTaskTargets`, `assertDepartmentsInWorkspace`) | `ASSIGN_USER`, `ASSIGN_DEPARTMENT` | — | prompt4 | implemented | — |
| Attendance, HRMS, Reports, Location, Projects, Departments, Workspace | own modules; none registers automation triggers or actions | — | — | — | **missing as automation capabilities** (they emit outbox events, e.g. `hrms.approval.apply`, `department.member.added`) | Part 5 |

### Traced rule (end to end)
1. Web/mobile → `POST /api/v1/workspaces/:id/automations` → `AutomationsController.createRule` → `AutomationsService.createRule`: `automation.manage`, `assertCapacity('automations_max')`, **new:** `legacyDefinitionOrThrow` (registry + workspace references) → transaction writes `automation_rules` + version 1 (legacy JSON + `definition`).
2. A task write calls `OutboxService.recordEvent('task.created')` → `outbox_events` PENDING → standalone dispatch claims it (PROCESSING) → `dispatchToHandlers` → `AutomationsService.handleDomainEvent`.
3. Event-id set (in memory) → trigger map → 1.5 s per-task window → active `LEGACY` rules of the workspace → trigger type → chain depth ≤ 5 → `(ruleId, causationId)` existing-run check → scope → conditions → `executeActions`.
4. `executeActions`: entitlement (`automation` module, FULL access) + `MeteringService.blockedReason('automation_runs')` → principal re-check (`assertActiveWorkspacePrincipal` + `automation.manage`) → `automation_executions` RUNNING → `MeteringService.record('automation_runs', 'auto:<executionId>')` → actions in order → status, `automation.failed` outbox event on failure.

### Traced metered operation (`automation_runs`)
`MeteringService.blockedReason` reads `EntitlementsService.remaining` (plan limit) and, only if `usage_rates.automation_runs` is active with `restrict_when_empty`, compares `WalletsService.available` (sum of all wallet kinds) with the cost. After the run starts, `MeteringService.record` inserts `usage_records(reference = auto:<executionId>)` (unique → counted once), bumps `usage_counters`, raises usage alerts, and if a rate is active calls `WalletsService.charge(reference = usage:auto:<id>)`, which spends PROMO → PREPAID → CASH all-or-nothing. `INSUFFICIENT` only logs a warning: **the run is already done and is not charged** (no debt record). No `usage_rates` row exists by default (`is_active = false`), so automation runs are limit-counted but free today.

## 2. Wallet ownership map

| Concern | Owner today (code) | What exists | Unknown / gap | Impact on automations |
| :--- | :--- | :--- | :--- | :--- |
| Pricing | `saas/modular/pricing.ts` (modules/seats), `usage_rates` (per metric, platform admin `PUT /platform/usage-rates/:metric`, `wallets.adjust`), AI: `AiPriceSnapshot`/markup/fx | Per-metric minor-unit rate with `unit_size` | No approved price for automation steps; AI priced separately | Paid steps cannot be quoted |
| Currency | Wallet: `platform_settings.branding.defaultCurrency` at wallet open; `usage_rates.currency` (default INR) is **never compared** with the wallet currency; AI: USD nanos + `ai_fx_rates` | Integer minor units (Int, ~2.1 bn cap) | Currency mismatch rule, FX ownership | Charging could mix currencies |
| Entitlements | `EntitlementsService` (plan + overrides + modular seats), catalog `automation`, `automations_max`, `automation_runs` | Module/limit checks | — | Used for availability (`MODULE_NOT_ENTITLED`, `WORKSPACE_READ_ONLY`) |
| Included allowances | Plan limits (`automation_runs` monthly) ; AI `included_nanos` per period | Counted, not priced | Interaction between allowance and wallet charge | Run meter only |
| Authorization (who may spend) | Customer `billing.payments.make` for recharge; platform `wallets.adjust`; usage charges need no person | — | Who may authorize automation spend; per-rule caps | Paid steps blocked |
| Reservations / holds | **None** (wallet), none (AI uses pre-checks) | Check-then-act `blockedReason` | Reserve/commit/release API | Concurrent runs can overspend; paid steps blocked |
| Usage reporting | `MeteringService.record` (unique reference) | Idempotent usage rows | — | Run meter usable |
| Settlement | `WalletsService.charge` after the fact; failures logged only | Ledger row per kind | Debt / failed-settlement record | Paid steps blocked |
| Refunds | `WalletsService.credit(category REFUND)` (billing), AI `refund_of` | Manual/billing driven | Refund on failed/compensated step | Paid steps blocked |
| Reconciliation | **None** for wallets (no job compares `usage_records`, `wallet_transactions`, balances); AI has invoices | — | Owner and schedule | Recorded blocker |
| Limits | Plan limits + usage alert percents + wallet `alert_minor` | Alerts | Spend caps per rule/workspace | Policy refs reserved (`policy.policyRefs`) |
| Transaction visibility | Customer `GET /workspaces/:id/billing/wallet` (portal ledger), platform `GET /platform/wallets`, `/wallet-transactions` (`wallets.read`) | Ledger pages | Per-automation attribution | Receipts must reference execution ids |

**Who can quote:** nobody for automation steps. **Who can commit a charge:** only `WalletsService` (`debit`/`charge`), called by billing, commerce admin and `MeteringService`. **What a receipt means today:** a `wallet_transactions` row means money/credits left a wallet for `reference`; a `usage_records` row means usage was counted, not that it was paid.

**Decision (DEC-215):** until an approved Central Wallet Architecture names the quote/reserve/commit/refund contract, every `PER_USE` capability stays `UNAVAILABLE` with `BILLING_CONTRACT_MISSING`, and WhatsApp delivery from automations is refused at configuration. Foundation reads never call the wallet (proven by tests).

## 3. Re-check of earlier findings (this revision)

| Finding | Source | Result now |
| :--- | :--- | :--- |
| Automation principal re-check | HIER-015 (Prompt 4) | **Holds**: `assertActiveWorkspacePrincipal` + `automation.manage` at execution; per-action `assertTaskReadable` + project action checks. |
| Round-robin assignment | HIER-015 | **Holds with caveats**: candidates are active internal members, filtered by project eligibility and the principal's assign scope; selection is *least open tasks, then id* under `pg_advisory_xact_lock(hashtext('automation-rr:<ws>'))` — it is least-loaded, not strict round-robin, and the lock error is swallowed (`.catch(() => null)`). AUTO-004. |
| `(ruleId, causationId)` dedup | HIER-015 | **Partial**: a `findFirst` check, no unique constraint; in-process duplicates are stopped by the in-memory event-id set, cross-instance races are possible only if two workers dispatch one event (the outbox claim prevents that). The new `execution_key` unique index is the Studio fix. |
| Outbox delivery | HIER-022 | **Holds** for claim/retry. New: the automation handler catches every rule error, so a failed rule is never retried by the outbox (failure is recorded as an execution + `automation.failed`). AUTO-003. |
| New: 1.5 s window | — | `handleDomainEvent` drops *every* event for the same task and trigger within 1.5 s, including distinct events (two quick status changes). Silent loss. AUTO-002 (owner Part 3; the Studio worker dedups by `execution_key` instead). |
| New: unknown action types | — | Were recorded as SUCCEEDED no-ops. **Fixed**: `AUTOMATION_ACTION_UNSUPPORTED` fails the action visibly; create/update reject them. |
| New: web client contract | — | **Fixed** (§7). |

## 4. Workflow definition, schema v1

Extends the approval engine graph (`approvals/engine/definition.ts`): same node fields (`id`, `name`, `x`, `y`, `config`), same edges (`id`, `from`, `to`, `port`), same issue format (`severity`, `path`, `message` + `code`). New: `kind` (`TRIGGER | CONDITION | ACTION`) and `capability: { key, version }` instead of a fixed node-type list.

```jsonc
{
  "schemaVersion": 1,
  "scope": { "type": "WORKSPACE" | "PROJECT" | "DEPARTMENT", "id": null | "<uuid>" },
  "policy": { "onActionFailure": "STOP_ON_FAILURE" | "CONTINUE_INDEPENDENT", "policyRefs": ["billing.spend_cap"] },
  "nodes": [
    { "id": "trigger", "kind": "TRIGGER", "capability": { "key": "tasks.trigger.task_created", "version": 1 }, "config": {}, "x": 0, "y": 0 },
    { "id": "cond", "kind": "CONDITION", "capability": { "key": "tasks.condition.task_fields", "version": 1 },
      "config": { "logicalOperator": "AND", "conditions": [{ "field": "priority", "operator": "EQUALS", "value": "URGENT" }] } },
    { "id": "note", "kind": "ACTION", "capability": { "key": "tasks.action.add_comment", "version": 1 },
      "config": { "content": "Escalated {{trigger.task.title}}" } }
  ],
  "edges": [ { "id": "e1", "from": "trigger", "to": "cond", "port": "next" }, { "id": "e2", "from": "cond", "to": "note", "port": "true" } ],
  "presentation": { "builder": "WEB" | "MOBILE" | "LEGACY_FORM", "viewport": { "x": 0, "y": 0, "zoom": 1 }, "notes": "" }
}
```

Rules (`parseDefinition` + `validateGraphStructure`): supported schema version; node ids `^[A-Za-z][A-Za-z0-9_-]{0,63}$`, unique, stable for the life of the rule; exactly one trigger, at least one action; edges reference existing nodes, never into the trigger, no self loops, no cycles (Kahn), every node reachable; ports `next` (trigger/action) and `true`/`false` (condition); ≤ 60 nodes, ≤ 120 edges, ≤ 16 KB config per node.

Variables: `{{trigger.<output>}}` (trigger outputs, e.g. `task.title`) and `{{nodes.<nodeId>.<output>}}` (only upstream ancestors, only declared outputs, only in inputs with `allowVariables`). The legacy engine resolves none, so `engine = LEGACY` rejects them.

Identity:
- **Draft** — `automation_rules.draft_definition` + `draft_revision` (optimistic concurrency: a save must name the revision it edits), `draft_updated_at/by`.
- **Published version** — immutable `automation_rule_versions` row (`rule_id`, `version`) with `definition`, `schema_version`, `definition_hash` (sha256 of the canonical definition without presentation). A CHECK keeps the three together.
- **Execution** — `automation_executions.execution_key = sha256(versionId:sourceEventId)`, unique. One published version handles one event once, across instances and retries.

Builder input/output contract (both clients): read `GET /workspaces/:id/automations/capabilities` (filtered descriptors, `registryRevision`), edit a v1 definition, call `POST .../definitions/validate` (`mode: CONFIGURE` while editing, `PUBLISH` before going live), read an existing rule with `GET /automations/:id/definition` (`published.source = STORED | CONVERTED_FROM_LEGACY`, `legacyCompatible`, `draft`). Clients never decide availability; they show server reasons.

Upgrade / rollback behaviour:
- **Legacy rules**: unchanged columns, `engine = LEGACY`, read through the adapter (lossless for every shape the legacy engine runs; unknown types kept in `automations.legacy.unmapped_*` placeholder nodes). Backfill writes `definition` only where it is null.
- **Unknown node versions**: `CAPABILITY_VERSION_UNKNOWN` (configure/publish error); the Studio worker must refuse to run a version whose capability version is not registered (fail visibly, `CAPABILITY_VERSION_UNAVAILABLE`), never substitute another version.
- **Scheduled runs**: none exist for automations. In-flight rows (`QUEUED`, `RUNNING`) and undelivered outbox events are untouched by the migration (rehearsed).
- **Studio versions after a code rollback**: their legacy columns hold `{"triggerType":"STUDIO_V1_ONLY"}` and `[]` (`legacyColumnsForStudioVersion`), which pre-Studio code never matches.

## 5. Capability registry

`AutomationCapabilityRegistry` (global `AutomationRegistryModule`, no dependencies). Modules register from their own provider's `onModuleInit`:
- automations: `CoreAutomationCapabilitiesRegistrar` → `CORE_AUTOMATION_CAPABILITIES`
- AI: `ai/automation/ai-automation-capabilities.ts` `AiAutomationCapabilitiesRegistrar`

Descriptor: `kind`, `key` (dotted, lower case), `version`, `title`, `description`, `ownerModule`, `inputs`/`outputs` (`FieldSpec`: `name`, `type` ∈ string/text/integer/number/boolean/datetime/uuid/enum/string[]/uuid[]/enum[]/object/object[], `required`, `enum`, `entity` ∈ user/department/project/task_status/notification_event, `allowVariables`, `maxLength`), `sourceEvents` (triggers), `recipients` (resolver key), `requires` (`permissions`, `module`, `features`, `integration`), `billing` (`NONE` | `RUN_METER automation_runs` | `PER_USE meterKey + chargeabilityPolicyRef`), `implementation` (`IMPLEMENTED` with executor `LEGACY_RULE_ENGINE | STUDIO_WORKER`, or `NOT_IMPLEMENTED` with reason), `legacyType`, `validateConfig` (server only). Duplicate `key@version` and duplicate legacy types are refused at boot. `registryRevision` changes when the set changes.

Registered (registry contract v1, revision printed by the capabilities endpoint):

| Key @1 | Kind | Owner | Requires | Billing | State |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tasks.trigger.task_created`, `task_status_changed`, `task_priority_changed`, `task_assignee_added`, `task_completed`, `task_reopened`, `comment_created` | TRIGGER | automations | `automation.manage`, `task.read`, module `automation` | RUN_METER | implemented (legacy engine) |
| `tasks.condition.task_fields` | CONDITION | automations | `automation.manage` | NONE | implemented |
| `tasks.action.update_status` / `update_priority` / `assign_department` | ACTION | automations | + `task.update` | RUN_METER | implemented |
| `tasks.action.assign_user` | ACTION | automations | + `task.assign` | RUN_METER | implemented (resolver `automations.assignee.least_loaded_department_member`) |
| `tasks.action.add_comment` | ACTION | automations | + `comment.create` | RUN_METER | implemented |
| `notifications.action.send_notification` | ACTION | automations | + `task.read` | RUN_METER; `WHATSAPP` channel refused (`BILLING_CONTRACT_MISSING`) | implemented (resolver `notifications.recipients.event_audience`) |
| `automations.legacy.unmapped_trigger` / `unmapped_action` | TRIGGER / ACTION | automations | `automation.manage` | NONE | NOT_IMPLEMENTED (placeholders for stored unknown types) |
| `ai.action.generate_text` | ACTION | ai | + `ai.use` | PER_USE `ai_credits`, no policy | NOT_IMPLEMENTED + BILLING_CONTRACT_MISSING |

Filtering (`AutomationFoundationService.capabilityViews`): capabilities whose permissions the caller lacks are **omitted**; the rest carry `availability.state` and `reasons` (`NOT_IMPLEMENTED`, `BILLING_CONTRACT_MISSING`, `INTEGRATION_RESOLVER_MISSING`, `INTEGRATION_NOT_CONNECTED`, `MODULE_NOT_ENTITLED`, `FEATURE_NOT_ENTITLED`, `WORKSPACE_READ_ONLY`, `ENGINE_NOT_ACTIVE`).

Server validation (`definition-validator.ts`): **CONFIGURE** (shape, types, enums, unknown settings, variable references, legacy-engine compatibility; availability as warnings), **PUBLISH** (every capability available to this workspace and person now; unknown policy refs are errors), **EXECUTE** (Part 3 worker re-runs PUBLISH checks immediately before running). Workspace references (`entity` fields and scope ids) must exist in the workspace (`REFERENCE_NOT_IN_WORKSPACE`). Errors reach clients as `error.fieldIssues[] = { field: <definition path>, message, code }`.

## 6. Event envelope

`toAutomationEnvelope(DomainEvent)` → `{ schemaVersion: 1, workspaceId, organizationId, sourceEventId, sourceEventType, sourceEventVersion, occurredAt, actorId, resource: { type, id, version }, correlationId, causationId, chainDepth }`. Identity and references only (no resource copy; the worker re-reads with the principal's access). Refused: global events, missing workspace/event id/type/resource, invalid time. `MAX_AUTOMATION_CHAIN_DEPTH = 5`.

## 7. Storage, API and client changes

Migration `backend/prisma/migrations/20261226000000_automation_studio_foundation/migration.sql` (additive):
- `automation_rules`: `engine` (default `LEGACY`, CHECK `LEGACY|STUDIO_V1`), `draft_definition` JSONB, `draft_revision` (CHECK ≥ 0), `draft_updated_at`, `draft_updated_by_id`; index `(workspace_id, engine, status)`.
- `automation_rule_versions`: `definition` JSONB, `schema_version`, `definition_hash` (CHECK all-or-none).
- `automation_executions`: `engine` (CHECK), `execution_key` (unique).
Rollback script: `backend/prisma/rollbacks/20261226000000_automation_studio_foundation.down.sql` (manual).

API (`contracts/api/openapi.json`, regenerated with `npm run openapi:export`; mobile `src/api/generated/openapi.ts` regenerated):
- `GET /api/v1/workspaces/{workspaceId}/automations/capabilities` — `automation.read`.
- `POST /api/v1/workspaces/{workspaceId}/automations/definitions/validate` — `automation.manage`; body `{ definition, mode?: CONFIGURE|PUBLISH, engine?: STUDIO_V1|LEGACY }`.
- `GET /api/v1/automations/{automationId}/definition` — `automation.read`.
- Existing create/update: now reject what the legacy engine cannot run (400 `AUTOMATION_DEFINITION_INVALID` with `fieldIssues`), and `PATCH` refuses `engine = STUDIO_V1` rules (`AUTOMATION_ENGINE_MISMATCH`).

Clients: web `src/lib/automations/contract.ts` (paths, form → request mapping, status tones), `src/lib/api/automations.api.ts` (real routes), `src/app/automations/page.tsx` (status badges, `statusId`, simulate asks for a task); mobile `src/features/automations/types/capabilities.ts` (zod contract + `selectableCapabilities`), `fetchAutomationCapabilities`, `apiPaths.workspaceAutomationCapabilities|workspaceAutomationDefinitionValidate|automationDefinition`.

### Activation and cutover rule
- One rule, one engine: `automation_rules.engine`. The legacy worker (`handleDomainEvent`, `runForTask`) selects only `engine = 'LEGACY'`; the Studio worker (Part 3) must select only `engine = 'STUDIO_V1'`.
- Cutover of a rule (Part 3) is one transaction: insert the new immutable version (definition + `legacyColumnsForStudioVersion()`), then `UPDATE automation_rules SET engine = 'STUDIO_V1', active_version = $new WHERE id = $id AND engine = 'LEGACY' AND active_version = $expected` (0 rows → conflict, retry from read). No dual-run window exists because each worker filters on the column in the same query that loads rules.
- Do not expose cutover until the Studio worker runs: a `STUDIO_V1` rule has no executor today.

### Rollout / rollback procedure
1. `npx prisma migrate deploy` (additive; old code keeps working against the new schema).
2. Deploy code. Optional: run the backfill (`AutomationFoundationService.backfillDefinitions({ dryRun: true })`, then without `dryRun`); review `withIssues` (rules that the classic engine stores but cannot run as configured, e.g. unknown types, WhatsApp channel).
3. Rollback code only: safe (no `STUDIO_V1` rules exist in Part 1; later, their sentinel legacy columns never match).
4. Rollback schema: pause any `STUDIO_V1` rule, run the down script, delete the `_prisma_migrations` row, redeploy the previous code. Re-upgrading drops nothing from legacy columns; re-run the backfill (definitions are lost with the columns). Rehearsed in `test/e2e/automation-studio-migration-rehearsal-postgres.e2e-spec.ts`.

## 8. Verification (2026-12-05)

| Command (from `backend/` unless stated) | Exit | Result |
| :--- | :--- | :--- |
| `npx prisma validate` | 0 | valid |
| `DATABASE_URL=<task_management_automation_test> npx prisma migrate deploy` (fresh DB) | 0 | all migrations incl. `20261226000000_automation_studio_foundation` |
| `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p tsconfig.json` | 0 | 0 errors (whole tree, final run) |
| `npx tsc -p tsconfig.build.json --outDir <scratch>` | 0 | build compiles |
| `npx eslint src/modules/automations/foundation src/modules/ai/automation test/unit/automation-studio-foundation.spec.ts test/e2e/automation-studio-*.ts <modules>` | 0 | 0 problems; `automations.service.ts` keeps its 73 pre-existing findings, none on changed lines |
| `npx jest test/unit/automation-studio-foundation.spec.ts test/unit/phase8-engines.spec.ts test/unit/prompt4-assignment-overrides-automation.spec.ts` | 0 | 3 suites, **35/35** |
| unit + integration, all (`-w 2`, 6 GB heap) | 0 | **67/67 suites, 615/615** |
| `TEST_DATABASE_URL=… npx jest --config ./test/jest-e2e.json test/e2e/automation-studio-foundation-postgres.e2e-spec.ts` | 0 | **8/8** (role matrix for 13 actors, tenant isolation, plan gaps, validation, dual write, backfill, engine split, duplicate + concurrent delivery, unknown action, wallet/ledger/usage unchanged around reads, no bad queries / 5xx) |
| `REHEARSAL_DATABASE_URL=… npx jest --config ./test/jest-e2e.json test/e2e/automation-studio-migration-rehearsal-postgres.e2e-spec.ts` | 0 | **3/3** (upgrade, backfill, rollback + re-upgrade on 5 legacy rules × 2 versions, 3 runs incl. QUEUED/RUNNING, 1 pending outbox event) |
| PG regression: `prompt4-assignment-overrides-automation-postgres`, `team-access`, `cross-tenant-security` | 0 | **3/3**, **14/14**, **11/11** (first attempt of prompt4 and one team-access case timed out while `tsc` ran alongside; both pass on rerun) |
| `npm run openapi:export` (`TS_NODE_TRANSPILE_ONLY=true`) | 0 | diff = 3 new paths + `ValidateAutomationDefinitionDto` only |
| mobile `npm run generate:api && npm run check:api-drift` | 0 | OK |
| mobile `npx tsc --noEmit` / eslint on changed files / `jest tests/unit/automation-capabilities.test.ts` | 0 | 0 errors / 0 errors / **4/4** |
| web `npx tsc -p <scratch config excluding src/app/notifications/page.tsx>` | 0 | 0 errors (that page has another session's syntax errors) |
| web `npm test` | 0 | **36 suites, 202/202** (new `automation-contract.test.ts` 4/4) |

Not run: signed-in browser walkthrough of `/automations` and the mobile screens (no UI was redesigned; client contract covered by unit tests), Redis-backed multi-instance runs, live providers (none are called).

## 9. Unresolved dependencies

| Id | Dependency | Blocks |
| :--- | :--- | :--- |
| AUTO-BLK-001 | Approved Central Wallet Architecture (quote, reserve, commit, refund, reconciliation, currency) — `STATUS: BLOCKED`, `DEPENDENCY: owner-approved wallet contract` | Any `PER_USE` capability, WhatsApp delivery from automations, AI steps |
| AUTO-BLK-002 | Automation Studio pack Part 5 domain list | Domain capability inventory beyond the fallback list |
| AUTO-002…005 | See `.ai/KNOWN_ISSUES.md` §56 | Part 3 worker |

## 10. Handoff to Part 2
- Versions: workflow schema **v1**, registry contract **v1**, envelope **v1**.
- Paths/symbols: `backend/src/modules/automations/foundation/*` (`parseDefinition`, `validateGraphStructure`, `definitionHash`, `executionKey`, `AutomationCapabilityRegistry`, `validateAgainstRegistry`, `fromLegacyConfig`/`toLegacyConfig`, `legacyColumnsForStudioVersion`, `AutomationFoundationService`, `toAutomationEnvelope`), `ai/automation/ai-automation-capabilities.ts`.
- Part 2 needs: draft save (`draft_revision` compare-and-set) and publish endpoints (PUBLISH validation + version insert + sentinel legacy columns), builder screens on web and mobile reading the capability contract, a task picker for simulation.
- Baseline commands: §8 and `.ai/PROGRESS.md`.
