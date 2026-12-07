# Automation Studio — Part 3: dashboard, simple builder and publishing

Status: **IMPLEMENTED**, 2026-12-05, branch `feat/automation-studio-runtime` (worktree `/Users/muzammil/Documents/tms-automation-runtime`, on top of Parts 1–2, uncommitted). Prerequisites: Part 2 runtime (this branch); the Central Wallet contract is still PROPOSED (DEC-230), which only affects the cost panel's amounts.

## 1. What the web now does

| Route | Screen | Entry point |
| :--- | :--- | :--- |
| `/automations` | Dashboard (window 24 h / 7 / 30 / 90 days): active rules of total, runs, success rate with its denominator, failed, in progress; runs-per-day chart (succeeded / failed); latest runs; rule list with search, status, module and owner filters, paging; per-row menu: edit, activate / pause, duplicate, archive, delete (only never-published, never-run rules). First-use, loading, error and empty-filter states | Sidebar "Business operations → Automations" (`route-access.ts`: `automation.read`, module `automation`, not in personal workspaces, not for guests) |
| `/automations/new` | Guided builder (empty) | "New automation" (needs `automation.manage`) |
| `/automations/[ruleId]` | Guided builder for a rule; read-only for people without `automation.manage`; classic rules show a "Move to Studio" action (cutover, DEC-214) | Rule name in the list, "Edit" in the row menu |

Design direction (Unslop guidance, applied to the new screens only): product "rules that move a team's tasks forward without someone watching"; character exact, procedural, calm; world a dispatcher's run sheet; moments: the runs chart and the numbered step rail; signature: the mono `v3` pinned-version tag. Existing Graphite tokens and `ui/` components only; one accent (primary) for succeeded runs and the success rate.

## 2. Backend additions (Part 3)

New service `AutomationCatalogService` (`backend/src/modules/automations/runtime/automation-catalog.service.ts`) and endpoints (all JWT):

| Method | Path | Permission | Notes |
| :--- | :--- | :--- | :--- |
| GET | `/workspaces/{ws}/automations/catalog?search&status&engine&module&ownerId&page&pageSize` | automation.read | Both engines; `items[]` with `activeVersion`, `hasUnpublishedDraft`, `trigger`, `steps`, `modules`, `lastRun`; `owners[]`, `modules[]` for filters |
| GET | `/workspaces/{ws}/automations/dashboard?days=1\|7\|30\|90` | automation.read | Window = last N days ending now; success rate = succeeded / (succeeded + failed) of runs started in the window (cancelled/skipped excluded; `successRateDenominator` returned); pending = open runs now (incl. started earlier); series bucketed by the workspace time zone |
| GET | `/workspaces/{ws}/automations/executions?days&outcome&ruleId&page&pageSize` | automation.read | Same window and visibility as the dashboard: totals reconcile with this list |
| POST | `/workspaces/{ws}/automations/estimate` `{definition}` | automation.read | Per step: classification, meter, insufficient-funds policy, estimate (see §4); `authorizesSpend: false` |
| POST | `/automations/{id}/duplicate` | automation.manage | New Studio DRAFT "Copy of …"; capacity-checked; audited |
| DELETE | `/automations/{id}` | automation.manage | Only rules with no versions and no runs; else 409 `AUTOMATION_HAS_HISTORY` (archive keeps history) |
| POST | `/automations/{id}/status` `{status, expectedStatus?}` | automation.manage | ACTIVE re-runs publish checks + active-rule limit; CAS on `expectedStatus` → 409 `AUTOMATION_STATUS_CONFLICT`; audited |
| PUT | `/automations/{id}/draft` (Part 2) | automation.manage | Now also takes `name`, `description` |

Visibility (rows and counts alike): `automation.manage` sees all rules of the workspace; readers see WORKSPACE rules, PROJECT rules of projects they can open (`ProjectAccessService.getAccessibleProjectIds`) and DEPARTMENT rules of their departments.

Publishing rechecks (`AutomationStudioService.publish`, `AutomationFoundationService.assertActivatable`), all against fresh entitlements (`entitlements.invalidate` first): module, permissions, actor scope and capability state (PUBLISH validation with the publisher's live availability), integration readiness (capability availability), workspace references, fan-out and sub-workflow pins, schedule has a future run (`SCHEDULE_HAS_NO_FUTURE_RUN`), active-rule limit (`AUTOMATION_ACTIVE_LIMIT_REACHED`, 403 with `limit`, `used`, `metric`), budget policy (non-blocking `warnings`: `SPEND_PAUSED`, `BUDGET_ZERO`). The classic `/activate` endpoint applies the same activation check to Studio rules. Every publish, rejected publish, status change, duplicate and delete writes an audit log entry; runs and versions are never deleted with a rule that has history.

Condition language addition: relative time values `{ "relative": "now", "offsetSeconds": -3600 }` ("due date before now") resolved with the runtime clock.

## 3. Simple-mode compatibility rules (Part 4 must keep these)

Implemented in `web-frontend/src/lib/automations/studio.ts` (`simpleModeBlockers`, `toSimpleModel`, `fromSimpleModel`), unit-tested.

A definition is simple when **all** hold: exactly one trigger; at most one CONDITION node and it is `core.condition.expression@1` with a flat `AND`/`OR` group of leaves (no nested groups or NOT); every edge port is `next` or `true`; the graph is one straight path (no node with two exits or two entries); ACTION nodes are not `flow.*` except `flow.delay`; node `runtime` uses only `onInsufficientFunds` / `optional`. Anything else (branches, `false`/`timeout`/`fallback` exits, joins, event/approval waits, sub-workflows, retries/timeouts, classic `tasks.condition.task_fields`) is advanced: simple mode lists why, shows the steps read-only and never writes the rule.

When simple mode saves it keeps every node id, `name`, `x`, `y`, existing edge ids, `policy.policyRefs` and `presentation` (only `presentation.builder` defaults to `WEB`); new nodes get ids `step-<random>` and are placed below the previous step. Round trip of an unchanged definition is byte-for-byte equal (test).

Triggers offered in simple mode: every available TRIGGER except webhook (payload schema is advanced). Actions: every available ACTION except `flow.*` other than delay; unavailable capabilities are shown disabled with the server's reasons.

## 4. Quote and error payloads

Estimate (never a spend authorization; the charge is decided again at dispatch):

```json
{ "estimatedAt": "2026-12-05T14:34:00.000Z", "authorizesSpend": false, "billingVisible": true,
  "spend": { "paused": false, "pausedReason": null, "monthlyBudgetMinor": null },
  "steps": [
    { "nodeId": "comment", "classification": "RUN_METER", "estimate": { "kind": "RUN_METER" } },
    { "nodeId": "paid", "classification": "PER_USE", "meterKey": "test_priced", "onInsufficientFunds": "BLOCK",
      "estimate": { "kind": "CHARGEABLE", "amountMinor": 25, "currency": "INR", "unitPriceMinor": 25, "unitSize": 1, "priceVersion": "…" } },
    { "nodeId": "ai", "classification": "PER_USE", "estimate": { "kind": "UNKNOWN", "reason": "BILLING_CONTRACT_MISSING" } } ],
  "billingLink": "/billing" }
```
Other estimate kinds: `INCLUDED`, `FREE`, `UNKNOWN/PRICE_MISSING`, `HIDDEN/BILLING_VIEW_REQUIRED` (no amounts, no `spend`, for people without billing.view), `UNAVAILABLE/PERSONAL_WORKSPACE`.

Errors (filter shape `{ success:false, error:{ code, message, fieldIssues?, limit?, used?, metric? } }`): `AUTOMATION_DEFINITION_INVALID` + `fieldIssues[{field:"nodes[4].config.statusId", code, message}]`; `AUTOMATION_DRAFT_CONFLICT` (409); `AUTOMATION_STATUS_CONFLICT` (409); `AUTOMATION_ACTIVE_LIMIT_REACHED` (403 + `limit`, `used`, `metric`); `AUTOMATION_NOT_PUBLISHED` (409); `AUTOMATION_HAS_HISTORY` (409); `PERMISSION_DENIED` (403). The builder maps `fieldIssues` to the field (`issuesByField`), keeps every input on any failure, and on a draft conflict offers "Load their version" or "Keep mine" (re-base on the latest revision, then save again).

## 5. Representative saved definitions

1. **Overdue escalation (the journey)** — `tasks.trigger.task_status_changed@1` → `core.condition.expression@1` (`AND`: `task.dueDate LT {relative: now}`, `task.priority IN [URGENT, HIGH, MEDIUM]`) → `tasks.action.add_comment@1` ("Overdue and still open: {{trigger.task.title}}") → `tasks.action.update_priority@1` (`URGENT`). Saved and published in the browser; stored in `task_management_automation_rt_test` as rule "Escalate overdue tasks"; also in `web-frontend/tests/unit/automation-studio-simple.test.ts` and `backend/test/e2e/automation-studio-builder-api-postgres.e2e-spec.ts`.
2. **Advanced graph** (must stay read-only in simple mode) — manual trigger → OR/NOT condition → `true`/`false` comments → join on `flow.delay` with `runtime.maxAttempts`, viewport and notes in `presentation`; e2e round trip proves both builders read it unchanged.
3. **Paid step preview** — `test.action.priced` (sandbox PER_USE) with `onInsufficientFunds: BLOCK` plus `ai.action.generate_text` (unknown cost).

## 6. Deferred domain scenarios
- **"Task becomes overdue" trigger** — there is no overdue domain event (`task.overdue` is only a reminder notification in `task-reminders.service.ts`). The journey uses "Status changed" + "due date before now"; a real overdue trigger (event or schedule-based scan) belongs to Part 5 domain capabilities.
- **Starter templates** — no authoritative template catalog for automations exists; nothing is offered (Part 7 owns template management).
- **Advanced editor** — Part 4; simple mode already routes advanced graphs there (read-only notice).
- **Mobile** — navigation and generated types stay compatible (no mobile screen changes); mobile Studio screens are a later part.

## 7. Verification (2026-12-05)

| Command / check | Exit | Result |
| :--- | :--- | :--- |
| backend `tsc --noEmit` (6 GB heap) | 0 | 0 errors |
| backend `eslint` runtime/, foundation/, new e2e spec | 0 | 0 problems (`automations.service.ts` keeps 71 pre-existing findings, down from 73) |
| backend unit + integration (`-w 2`) | 0 | **69/69 suites, 643/643** |
| PG `automation-studio-builder-api-postgres` (new) | 0 | **7/7**: journey through the API with zero billable side effects (wallet, ledger, holds, usage, runs unchanged by draft/reopen/save/estimate/duplicate/publish) and observed execution; guest, custom-role reader and other tenant get 403 on create/draft/publish/status/duplicate/delete/activate; role downgrade between open and publish → 403, restored → 200; draft CAS conflict; failed publish keeps the draft with field-mapped issues; status CAS; active-rule limit on publish and classic activate read fresh; hidden financial fields, missing price, unknown cost; paging/search/status/owner/module filters; project-scoped rule hidden from rows and counts for a reader; dashboard totals = execution list for 1/7/30 days; delete refused with history; advanced graph round trip |
| PG regression: runtime, foundation, rehearsal, prompt4, team-access, cross-tenant, saas-platform | 0 | **15/15, 8/8, 3/3, 3/3, 14/14, 11/11, 56/56** |
| web `node --test tests/unit/automation-studio-simple.test.ts` (new) | 0 | **5/5** (round trip, reorder keeps ids/layout, advanced blockers, variables, preview text) |
| web `npm test` | 0 | **209/209** |
| web `tsc` (excluding the broken `notifications/page.tsx`) | — | 0 errors in automation files; 33 pre-existing errors in HRMS payroll pages (AUTO-UI-003) — `next build` **BLOCKED** by those files, not by this part |
| `npm run openapi:export` | 0 | vs HEAD: +20 paths (Part 2 + 3), `/automations/{id}` gains DELETE; 2 unrelated entries restored (AUTO-UI-005) |
| mobile `generate:api`, `check:api-drift`, `tsc` | 0 | OK, OK, 0 errors |

Browser journey (isolated API :4106 and web :3106 from this worktree, own `task_management_automation_rt_test`, fixture owner signed in with the test OTP): sidebar → Automations (workspace switch Personal A → WS Alpha One) → dashboard with real totals → New automation → "Status changed", conditions "Due date is before now" and "Priority is one of Urgent, High, Medium", actions "Change priority → Urgent" and "Add comment" with `{{trigger.task.title}}` → Save (created, reopened at `/automations/<id>`) → reordered → a concurrent save from another session produced the conflict banner with input kept → Keep mine → Saved → Publish with the plan limit lowered after opening the editor → "Your plan allows 4 active automations… Your draft is kept" → limit restored → Published v1 → status change on the overdue task → run SUCCEEDED in seconds: comment "Overdue and still open: Late invoice", then priority; billing NONE, 0 holds → dashboard updated → workspace switch to WS Alpha Two shows the first-use state → edit and publish v2 with the success banner. Found and fixed during the walk: duplicate chart ticks, success banner cleared by reload, wrong status-group value (`IN_PROGRESS` → `ACTIVE`).
