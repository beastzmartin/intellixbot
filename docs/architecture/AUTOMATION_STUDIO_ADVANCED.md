# Automation Studio — Part 4: Advanced Visual Builder and Workflow Lifecycle

Status: **IMPLEMENTED & VERIFIED**, 2026-12-06, integrated on branch `feat/mobile-app` (on top of Parts 1–3). Read alongside `AUTOMATION_STUDIO_FOUNDATION.md` (Part 1), `AUTOMATION_STUDIO_RUNTIME.md` (Part 2), and `AUTOMATION_STUDIO_BUILDER.md` (Part 3). Decisions `DEC-241`–`DEC-244`; known issues `.ai/KNOWN_ISSUES.md` §65.

The advanced visual builder edits the exact same workflow definition schema v1 document as the simple builder, mobile viewer, and server worker. No parallel workflow engine or pricing engine is introduced: the Part 2 `AutomationRuntimeService` executes every published Studio version, `definition-validator.ts` + `graph-analysis.ts` validate graphs server-side, and `CentralWalletService` owns pricing, spend controls, reservations, and reconciliation.

## 1. Web Advanced Visual Builder

| Route | Screen & Access |
| :--- | :--- |
| `/automations/[ruleId]/advanced` | Full drag-and-drop canvas editor for an existing rule (read-only without `automation.manage`, or when viewing classic `LEGACY` rules) |
| `/automations/new/advanced` | Canvas editor for a new Studio rule (`automation.manage` enforced in `route-access.ts`; created on first save) |
| `/automations/[ruleId]` | Simple builder (Part 3) — round-trips linear rules seamlessly ("Advanced builder") and opens non-linear/advanced graphs read-only with plain-English blocker reasons + "Open in the advanced builder", preserving the complete graph |

### Changed & Added Web Paths
- `web-frontend/src/components/automations/AdvancedBuilder.tsx`: Drag-and-drop canvas, searchable node palette, configuration inspector, variable selector, typed nested branch editor (`AND` / `OR` / `NOT` up to depth 4), schedule editor, pinned sub-workflow picker, step runtime policy controls (`join`, `maxAttempts`, `timeoutSeconds`, `onInsufficientFunds`), version history & diff drawer, authorized rollback dialog, conflict banner, local autosave recovery banner, and live wallet/budget/allowance cost panel.
- `web-frontend/src/components/automations/AutomationBuilder.tsx`: Shared `FieldInput`, `FieldError` (`aria-invalid` + `aria-describedby`), `ScheduleEditor`, and upgraded `ConditionRow` (grouped `<optgroup>` fields, `number`, `boolean`, `calendar`, `task.statusId`, and custom `event.data.*` / `task.customFields.*` path switching).
- `web-frontend/src/lib/automations/graph.ts`: Pure immutable graph state, layered `autoLayout`, `fitViewport`, cursor-anchored `zoomAt`, `HISTORY_LIMIT = 100` `undo`/`redo`, `placeIssues`, `guaranteedBefore`, `variablesAt` (including webhook `payloadSchema` tokens), `conditionFieldsAt` (task fields, `now` calendar operators, trigger/webhook outputs, and branch-guaranteed upstream step outputs), and `localStorage` recovery helpers.
- `web-frontend/src/lib/automations/studio.ts`: Extended `ConditionFieldSpec` / `OPERATORS_BY_TYPE` (`number`, `boolean`, `calendar`) and `simpleModeBlockers`.
- `web-frontend/src/lib/api/automation-studio.api.ts`: Typed API client for `publishCheck`, `versions`, `version`, `compareVersions`, `rollback`, and enriched `estimate` (`steps[].reach` incl. `'UNREACHABLE'`, `range`, and live `spend` wallet/budget/allowance summary).
- `web-frontend/src/lib/workspace/route-access.ts`: Explicit `/automations/new` (`automation.manage`) prefix above `/automations` (`automation.read`).
- `web-frontend/src/app/automations/new/advanced/page.tsx` & `web-frontend/src/app/automations/[ruleId]/advanced/page.tsx`.
- `web-frontend/tests/unit/automation-advanced-graph.test.ts` (10 unit tests) & `web-frontend/tests/unit/automation-studio-simple.test.ts` (5 unit tests).

### Interaction & Accessibility Model
- **Add**: Drag any capability from the palette and drop onto the canvas at exact world coordinates, click a palette item (attaches to the selected step's first free exit or canvas center), or activate any port chip ("After `<Step>` · `<port>`") and pick the next step via mouse or keyboard (`Enter`).
- **Move**: Pointer-drag steps (`setPointerCapture`, `touch-action: none`, `-webkit-user-select: none`) or press Arrow keys on a focused step (`8 px`, `Shift + Arrow` `40 px`); consecutive moves coalesce into a single undo entry.
- **Connect & Disconnect**: Drag from a port chip onto a target step, use the inspector's per-exit **Connect to…** selector (keyboard shortcut `C` on a focused step), or click **+ Add step** on any unconnected exit card. Self-loops, cycles, edges into the trigger, and duplicate edges are refused immediately and announced via the ARIA live region.
- **Remove**: `Delete` / `Backspace` on a focused step or edge, toolbar button (`role="toolbar" aria-label="Canvas controls"`), or inspector action.
- **Viewport & Layout**: `Ctrl`/`Cmd` + wheel zoom around pointer, toolbar `+` / `-`, `F` fit-to-screen, `L` ("Arrange") layered barycentric auto-layout, background pointer-pan, and interactive minimap click-to-center.
- **Validation Focus**: Server `publish-check`, `publish`, and `rollback` errors/warnings map onto exact `nodeId`, `edgeId`, config `field`, `runtime.*` policy, or workflow-level `policy.*` (`policy.budget`, etc.). Clicking any issue pans/selects the offending step or workflow inspector and focuses the exact input (`aria-invalid="true"`).
- **Autosave & Conflict Recovery**: Unsaved edits persist to `localStorage` (`intellix.automation.advanced.<workspaceId>.<ruleId|new>`) after `600 ms` with `baseRevision` preserved; saving against a newer server `draftRevision` raises `409 AUTOMATION_DRAFT_CONFLICT` with **Load their version** / **Keep mine** resolution.

## 2. Backend API, Migrations & LifecycleImpact

### Endpoints (all JWT-authenticated under `/api/v1`)

| Method | Path | Permission | Behavior |
| :--- | :--- | :--- | :--- |
| `POST` | `/automations/{id}/publish-check` | `automation.manage` | Dry-run of all publish gates on `{ definition? }` or saved draft; returns `{ valid, issues[], cost, definitionHash }` (`cost` gated by `billing.view`) |
| `GET` | `/automations/{id}/versions` | `automation.read` | Newest-first immutable history: `versionId`, `version`, `publishedAt`, `publishedBy`, `isActive`, `restoredFromVersion`, `changeNote`, `semanticHash`, `nodes`, `edges`, `runs { total, open }`, plus `draft { revision, semanticHash, differsFromActive }` |
| `GET` | `/automations/{id}/versions/{version}` | `automation.read` | Returns stored immutable definition for one version |
| `GET` | `/automations/{id}/versions/compare?from=&to=` | `automation.read` | Structural & layout diff (`from`/`to` = version integer or `draft`) |
| `POST` | `/automations/{id}/rollback` | `automation.manage` | Revalidates historical version under **current** live permissions, entitlements, references, sub-workflow chain, schedule, and spend budget, then publishes as immutable `v(N+1)` with `restoredFromVersion` and `changeNote` |
| `POST` | `/workspaces/{ws}/automations/estimate` | `automation.read` | Returns `steps[].reach` (`ALWAYS` / `CONDITIONAL` / `UNREACHABLE`), conditional `range` (`minMinor`, `maxMinor`, `exact`, `unknownSteps`, `conditionalPaidSteps`), and live `spend` summary (`walletBalanceMinor`, `walletHeldMinor`, `walletAvailableMinor`, `monthlyBudgetMinor`, `monthlyUsedMinor`, `monthlyRemainingMinor`, `runAllowance`) when caller holds `billing.view` |

### Migrations (Additive Only — Zero Destructive DDL)
- `backend/prisma/migrations/20261230000000_automation_runtime_wallet_holds/migration.sql` (+ `rollbacks/*.down.sql`): Studio runtime execution, step runs/attempts, event inbox, schedules, webhook endpoints/deliveries, and `wallet_holds` / `wallet_spend_controls`.
- `backend/prisma/migrations/20261231000000_automation_version_lineage/migration.sql` (+ `rollbacks/*.down.sql`): Adds `restored_from_version INT NULL` (`CHECK >= 1 AND < version`) and `change_note TEXT NULL` on `automation_rule_versions`.

## 3. Graph Semantics & Validation Contract (Part 5 Reference)

Module `backend/src/modules/automations/foundation/graph-analysis.ts` computes reachability from trigger nodes first (`reachable: Set<string>`), then evaluates in topological order:
- **`reachOf(facts, nodeId)`**:
  - `'UNREACHABLE'`: Not reachable from any trigger (e.g., disconnected draft nodes; excluded from `costBounds`).
  - `'ALWAYS'`: Reachable from a trigger with empty `required` choice set — runs on every execution whose upstream steps succeed.
  - `'CONDITIONAL'`: Requires at least one branch/port choice (`condition:true|false`, wait `rejected|timeout`, sub-workflow `failed|timeout`, paid `fallback`).
- **`guaranteed(nodeId)`**: Upstream steps guaranteed to have completed with outputs whenever `nodeId` executes (`ANY` join → intersection over reachable incoming edges; `ALL` join → union).
- **`exclusiveInputs(nodeId)`**: Pairs of incoming edges with contradictory `node:port` requirements (cannot both arrive in one run).

### Explicit Join Behavior (`node.runtime.join`: `'ANY'` default | `'ALL'`)

| Upstream Outcome When All Incoming Sources Settle | `ANY` Join | `ALL` Join |
| :--- | :--- | :--- |
| All incoming sources arrived via matching port | Executes **once** | Executes **once** |
| At least one arrived; sibling branch not taken (`SKIPPED` or exited another port) | Executes **once** | `SKIPPED` |
| One arrived, sibling `FAILED`/`DEAD_LETTER`, policy `CONTINUE_INDEPENDENT` | Executes **once**; run ends `FAILED` | `SKIPPED`; run ends `FAILED` |
| Any step `FAILED`/`DEAD_LETTER`, policy `STOP_ON_FAILURE` | Open `PENDING`/`READY`/`WAITING` steps `CANCELLED` (cascades to child `SUBWORKFLOW` runs); run ends `FAILED` | Same (`SKIPPED` stays `SKIPPED`) |
| Run cancelled (`POST /automation-runs/:id/cancel`) | Open steps & joins `CANCELLED`; active child `SUBWORKFLOW` runs cancelled recursively; in-flight provider holds stay in `REVIEW` | Same |
| Zero incoming sources arrived | `SKIPPED` | `SKIPPED` |

### Validation Issue Codes & Paths

| Code | Severity | Path | Condition |
| :--- | :--- | :--- | :--- |
| `VARIABLE_NOT_ON_ALL_PATHS` | `ERROR` | `nodes[i].config.<field>` / `nodes[i].config.expression` | Template `{{nodes.X.out}}` or condition expression path `nodes.X.out` where `X` is upstream on some branches only |
| `VARIABLE_NODE_UNKNOWN` / `VARIABLE_NOT_UPSTREAM` / `VARIABLE_OUTPUT_UNKNOWN` / `VARIABLE_UNKNOWN` | `ERROR` | `nodes[i].config.<field>` / `nodes[i].config.expression` | Invalid `nodes.<id>.<out>` or `trigger.<out>` in either action templates or condition expressions |
| `JOIN_ALL_UNSATISFIABLE` | `ERROR` | `nodes[i].runtime.join` | `ALL` join over mutually exclusive branch exits |
| `JOIN_POLICY_UNUSED` | `WARNING` | `nodes[i].runtime.join` | `join` configured on a step with `<= 1` incoming edge |
| `TIMEOUT_PATH_MISSING` | `WARNING` | `nodes[i]` | `flow.wait_for_event`, `flow.wait_for_approval`, or `flow.subworkflow` has no `timeout` escalation edge |
| `RUNTIME_POLICY_INVALID` | `ERROR` | `nodes[i].runtime.*` | Invalid `join`, `maxAttempts`, `timeoutSeconds`, or `onInsufficientFunds` |
| `SUBWORKFLOW_VERSION_MISSING` | `ERROR` | `nodes[i].config.version` | Pinned `{ ruleId, version }` missing, not `STUDIO_V1`, or belongs to another workspace |
| `SUBWORKFLOW_SELF` / `SUBWORKFLOW_RECURSION` | `ERROR` | `nodes[i].config.ruleId` | Direct self-call or cycle across pinned sub-workflow call graph |
| `SUBWORKFLOW_TOO_DEEP` | `ERROR` | `nodes[i].config.ruleId` | Static call chain exceeds `RUNTIME_LIMITS.maxSubworkflowDepth` (`3`) |
| `SUBWORKFLOW_TRIGGER` / `SUBWORKFLOW_INPUT_MISMATCH` | `ERROR` | `nodes[i].config.ruleId` | Target version is not `automations.trigger.manual`, or requires `TASK` when caller has no task context |
| `ESTIMATE_EXCEEDS_BUDGET` | `ERROR` | `policy.budget` | Worst-case run cost `maxMinor` (including parallel branches and pinned sub-workflows) exceeds `monthlyBudgetMinor` |

## 4. Version Lineage, Sub-Workflows & Wallet Policy

- **Immutable Versions & In-Flight Pinning**: Every `publish` and `rollback` inserts a new `automation_rule_versions` row (`v(N+1)`). Active `WAITING`/`RUNNING` instances keep their original `versionId` and never migrate mid-run. Duplicate wait-release events (`satisfiedByEventId` + step status CAS) resume a waiting step **at most once**.
- **Authorized Rollback**: Checks live `automation.manage`, `expectedActiveVersion` CAS (`409 AUTOMATION_VERSION_CONFLICT`), unpublished draft protection (`409 AUTOMATION_DRAFT_UNPUBLISHED` unless `discardDraft: true`), and full `publishChecks` under **current** workspace entitlements, actor permissions, workspace references, sub-workflow chain, and `monthlyBudgetMinor`. Audited as `automation.rolled_back` or `automation.rollback_rejected`.
- **Sub-Workflow Runtime Semantics**:
  - Child runs execute with `depth = parent.depth + 1` (enforced `<= 3` at both publish and runtime) pinned to the exact `AutomationRuleVersion` resolved from `{ ruleId, version }`.
  - If a child run ends `FAILED`/`CANCELLED`/`EXPIRED`: if the parent `flow.subworkflow` node has a `failed` port edge, execution routes along `takenPort: 'failed'`; otherwise the parent step fails with `failureCode: 'SUBWORKFLOW_FAILED'`.
  - Cancelling a parent run or hitting `STOP_ON_FAILURE` cancels open `WAITING` steps and cascades cancellation to active child runs.
- **Wallet Estimates & Sub-Workflow Roll-Up**:
  - `AutomationCatalogService.costBounds` ignores `'UNREACHABLE'` draft steps, computes `minMinor` over `'ALWAYS'` steps (accounting for remaining free allowance) and `maxMinor` conservatively summing all reachable parallel/conditional paid steps AND recursively summing pinned `flow.subworkflow` child definitions.
  - `AutomationStudioService.spendPolicy` evaluates both direct `PER_USE` nodes and `flow.subworkflow` callers so neither publishing nor rolling back a parent caller can bypass a lowered `monthlyBudgetMinor`. Live limits (`paused`, `monthlyBudgetMinor`, available wallet balance) are rechecked atomically inside `CentralWalletService` when each paid step executes.

## 5. Mobile Preservation & Read-Only Display

- **Changed/Added Mobile Paths**:
  - `mobile-frontend/src/features/automations/types/studioDefinition.ts`: `StudioDefinitionSchema`, `AutomationRuleDefinitionViewSchema` (`.passthrough()` so unknown/future config and `presentation` layout fields are never stripped), `basicEditBlockers(def)`, `outlineDefinition(def, studioNodeTitle)`, `studioNodeTitle`, and secret-redacting `describeStudioNodeSummary`.
  - `mobile-frontend/src/features/automations/components/StudioWorkflowOutline.tsx`: Graphite v2 read-only outline renderer showing reach badges (`WHEN`, `IF YES`, `IF NO`, `IF IT TIMES OUT`, `IF REJECTED`, `IF IT FAILS`), `JOIN: ALL PATHS` / `JOIN: ANY PATH` and `JOINS STEP ABOVE` indicators, unpublished draft banner, and explicit read-only preservation banner listing `basicEditBlockers`.
  - `mobile-frontend/src/features/automations/api/automationsApi.ts`, `hooks/useAutomations.ts`, `screens/AutomationDetailScreen.tsx`, `index.ts`, and `mobile-frontend/tests/unit/automation-studio-definition.test.ts` (`5/5` tests).

## 6. Verification Matrix (2026-12-06)

| Check | Command | Exit | Observed Result |
| :--- | :--- | :---: | :--- |
| Prisma schema & client | `cd backend && npx prisma validate && npx prisma generate` | `0` | Schema valid; Prisma Client `v5.22.0` generated |
| Backend TypeScript | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx tsc --noEmit -p tsconfig.json` | `0` | `0` errors across `src/` and `test/` |
| Backend compilation | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npm run build` | `0` | `nest build` succeeded |
| Backend ESLint | `cd backend && npx eslint src/modules/automations/{foundation,runtime} src/modules/saas/core/{central-wallet.service,saas-core.module,wallets.service}.ts test/fixtures/automation-graph.fixtures.ts test/unit/automation-{runtime-units,advanced-graph}.spec.ts test/e2e/automation-{runtime,studio-builder-api,advanced-builder}-postgres.e2e-spec.ts` | `0` | `0` errors, `0` warnings |
| Backend unit + integration | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx jest test/unit test/integration -w 2` (+ re-run of `platform-loader-settings.spec.ts` & `attendance-platform-integration.spec.ts`) | `0` | **75/75 suites, 705/705 tests PASS** (`automation-advanced-graph.spec.ts` `8/8`, `automation-runtime-units.spec.ts` `12/12`, `automation-studio-foundation.spec.ts` PASS) |
| PG16 E2E — Part 4 Advanced Builder | `TEST_DATABASE_URL=.../task_management_automation_rt_test npx jest --config ./test/jest-e2e.json --runInBand test/e2e/automation-advanced-builder-postgres.e2e-spec.ts` | `0` | **1/1 suite, 9/9 tests PASS** (v1 wait → v2 → rollback v3 → duplicate approval release → 1 continuation on v1; invalid refs/cycles/joins/branch-vars; sub-workflow recursion/depth/input/foreign; RBAC & permission loss; draft CAS & layout-only diff; parallel & sub-workflow budget block + pause/resume; failure/skip/cancel join & sub-workflow cascade + wallet `reconcile() === []`) |
| PG16 E2E — Parts 1–3 & Migration Rehearsal | `automation-runtime-postgres` (`15/15`), `automation-studio-builder-api-postgres` (`7/7`), `automation-studio-foundation-postgres` (`8/8`), `prompt4-assignment-overrides-automation-postgres` (`3/3`), `automation-studio-migration-rehearsal-postgres` (`3/3`) | `0` | **5/5 suites, 36/36 tests PASS** |
| PG16 E2E — RBAC, Cross-Tenant & SaaS Regression | `team-access.e2e-spec.ts` (`14/14` PASS), `cross-tenant-security.e2e-spec.ts` (`11/11` PASS), `saas-platform.e2e-spec.ts` (`55/56` PASS; 1 pre-existing `DEC-221` `freeMembers: 3` expectation on `GRANDFATHERED`) | `0` / `1` | **80/81 tests PASS** (`25/25` RBAC + tenant isolation PASS) |
| OpenAPI contract & Mobile sync | `cd backend && TS_NODE_TRANSPILE_ONLY=true npm run openapi:export` + `cd mobile-frontend && npm run generate:api && npm run check:api-drift && npm run check:permissions-drift` | `0` | `contracts/api/openapi.json` + `src/api/generated/openapi.ts` in sync; `300/300` permissions OK |
| Web TypeScript, Unit & Build | `cd web-frontend && npm run typecheck && npm test && npm run build` | `0` | `tsc` `0` errors; **39/39 suites, 221/221 tests PASS** (`automation-advanced-graph.test.ts` `10/10`, `automation-studio-simple.test.ts` `5/5`); `next build` succeeded for all routes |
| Mobile TypeScript, ESLint & Unit | `cd mobile-frontend && npm run typecheck` (`0` errors); `npx eslint` on touched automation files (`0` errors); `npx jest tests/unit/automation-studio-definition.test.ts tests/unit/automation-capabilities.test.ts tests/unit/part8/automations.test.ts --runInBand` | `0` | `tsc` `0` errors; ESLint `0` errors; **3/3 automation suites PASS** (`automation-studio-definition.test.ts` `5/5`); full `npm run test:unit`: `58/59` suites, `1,035/1,036` PASS (`1` unrelated pre-existing failure in `part9/hooks.test.ts` from concurrent Attendance edits) |
| Live production paid providers | Real WhatsApp / AI paid provider charges | `BLOCKED` | **Dependency**: Owner-approved Central Wallet Architecture (`DEC-215` / `DEC-230` / `AUTO-BLK-001`) + Part 6 provider executors; all wallet tests exercised isolated test funds & sandbox `test.action.sandbox_adv` only |

## 7. Technical Handoff to Part 5

1. **Reusable Graph Fixtures**: [`automation-graph.fixtures.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/fixtures/automation-graph.fixtures.ts) exports `gNode`, `gEdge`, `gDef`, `linearFixture`, `approvalJoinFixture(tag)`, `unsatisfiableJoinFixture`, `branchOutputMisuseFixture`, `cycleFixture`, `badReferenceFixture`, `callerFixture(ruleId, version)`, and `paidParallelFixture(paidKey)`.
2. **Validation & Capability Contract**: Register new Part 5 domain triggers, conditions, and actions in each owning module via `AutomationCapabilityRegistry.registerMany(...)` (`AutomationRegistryModule` is global). Declare `inputs`, `outputs`, optional alternate `ports`, `requires: { permissions, module, feature }`, `billing`, and `validateConfig` + workspace ownership checks so `validateAgainstRegistry` and both web builders (`AutomationBuilder` + `AdvancedBuilder`) surface them automatically with zero builder code forks.
3. **Event & Wait Correlation Rules**: Domain events routed into `AutomationRuntimeService.onDomainEvent(envelope)` must populate `eventId`, `workspaceId`, `eventType`, `resourceType`, `resourceId`, and `data` (include `data.taskId` when task-correlated) so `flow.wait_for_event` and `flow.wait_for_approval` correlate deterministically and deduplicate via `AutomationEventInbox`.
4. **Sample Lineage & Keyboard Evidence**: Preserved in §8–§9 of the initial Part 4 walk (v1 publish → waiting run → v2 publish → rollback to v1 as v3 → duplicate approval release → single v1 continuation; keyboard `Tab`, `Arrow`/`Shift+Arrow` coalesced undo, port-chip `Enter` add+connect, `C` connect, `L` auto-layout, `F` fit, `Ctrl+S` draft CAS, and palette drag-and-drop).
5. **Open Runtime / Domain Dependencies for Parts 5–8**:
   - Domain pack capabilities (Part 5): "task becomes overdue" scheduled/swept trigger (`AUTO-UI-001`), Projects/Approvals/Ideas/CRM/Attendance/Notifications Studio capability packs (`AUTO-BLK-002`).
   - Bounded `for-each` collection iteration (`AUTO-RT-004`, schema slot `iterationKey` already present on `AutomationStepRun`).
   - Production paid provider adapters & owner sign-off on `CentralWalletService` (`DEC-215` / `AUTO-BLK-001`, Part 6).
