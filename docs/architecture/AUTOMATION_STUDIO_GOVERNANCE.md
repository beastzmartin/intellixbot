# Automation Studio — Part 7: Templates, Testing Studio, analytics, administration and financial controls

Status: implemented 2026-12-07. Decisions DEC-250 … DEC-254. Known issues `.ai/KNOWN_ISSUES.md` §67.

## 1. Changed paths

Backend
- New `src/modules/automations/governance/`: `controls.ts` (pure: parse, merge, refusal), `templates.ts` (pure:
  sanitize/instantiate, built-ins), `simulator.ts` (pure walk), `automation-governance.service.ts`,
  `automation-templates.service.ts`, `automation-simulation.service.ts`, `automation-analytics.service.ts`,
  `governance.controller.ts` (workspace + `/platform/automations`), `governance.dto.ts`.
- New `src/common/simulation/simulation-guard.ts`; boundary checks added to `OutboxService.recordEvent`,
  `NotificationEngineService.dispatch`, `CentralWalletService.consumeIncluded/recordUsage/reserve/commit/refund`,
  `AutomationRuntimeService.startRun/executeStep`.
- New `src/modules/automations/runtime/evaluation-scope.ts`: the runtime's condition scope and `{{…}}` resolver,
  now shared by the worker and Testing Studio.
- Edited: `automation-runtime.service.ts` (claim filter, per-step policy, global spend pause, cost alerts, default
  low-balance behaviour, retention sweep, run detail timing/retries/ledger links/"ran as"),
  `automation-studio.service.ts` (build/publish access, publish policy issues, manual run refused while paused),
  `central-wallet.service.ts` (daily / per-run / per-workflow limits, alert thresholds), `platform-permissions.ts`
  (`automations.read|manage|finance`), `notification-delivery.service.ts` (lint only), `automations.module.ts`.
- Migration `20270101000000_automation_studio_governance` (+ `prisma/rollbacks/…down.sql`): tables
  `automation_controls`, `automation_templates`; columns on `wallet_spend_controls` (`daily_limit_minor`,
  `max_per_run_minor`, `rule_budgets`, `warn_at_percents`); indexes for analytics and retention.

Web: `app/automations/{templates,history,settings}/page.tsx`, `components/automations/TestingStudio.tsx` (Test
button in the builder), `components/admin/pages/automations.tsx` (Super Admin › Automations),
`lib/automations/governance.ts`, `lib/api/automation-studio.api.ts`.

Mobile: `features/automations/types/governance.ts` (shared contracts), API fetchers, `useAutomationHistory`,
`useAutomationRun`, `components/RecentRuns.tsx` (history + delivery states on the automations list).

## 2. API

| Method | Path | Permission |
|---|---|---|
| GET | `/workspaces/{ws}/automations/controls` | automation.read (spending section: billing.view) |
| PUT | `/workspaces/{ws}/automations/controls` | automation.manage; `spending` also billing.manage |
| GET | `/workspaces/{ws}/automations/templates[?category&search]` | automation.read |
| GET | `/workspaces/{ws}/automations/templates/{id}` | automation.read |
| POST | `/workspaces/{ws}/automations/templates/{id}/clone` | automation.manage + builder access |
| DELETE | `/workspaces/{ws}/automations/templates/{id}` | automation.manage (workspace templates) |
| POST | `/automations/{id}/save-as-template` | automation.manage |
| POST | `/automations/{id}/simulate` | DRAFT/DEFINITION: automation.manage; ACTIVE/VERSION: automation.read; RECORD input: task readable |
| POST | `/automations/{id}/owner` | automation.manage (new owner: active member with automation.manage) |
| GET | `/workspaces/{ws}/automations/history` | automation.read (charges/links: billing.view) |
| GET | `/workspaces/{ws}/automations/analytics` | automation.read (spend/budget/allowances: billing.view) |
| GET | `/workspaces/{ws}/automations/reconciliation` | billing.view |
| GET/PUT | `/platform/automations/controls` | automations.read / automations.manage (+ recent auth) |
| GET/PUT | `/platform/automations/workspaces/{ws}/controls` | automations.read / automations.manage (+ recent auth) |
| GET | `/platform/automations/queue` | automations.read |
| GET | `/platform/automations/finance` | automations.finance |
| GET/POST/PUT | `/platform/automations/templates[/{id}]` | automations.read / automations.manage |

`GET /automation-runs/{id}` gains `ranAs`, per-step `startedAt`, `finishedAt`, `durationMs`, `retries`,
`transactions[]` (billing.view only) and attempt times. All errors are RFC 7807 with stable `code`s.

## 3. Controls and permissions matrix

Three layers, most restrictive wins (`effectiveControls`): GLOBAL `settings` (Super Admin), workspace
`platform_settings` (Super Admin, per workspace), workspace `settings` (workspace admins). Unknown keys are refused.

| Control | GLOBAL | Per-workspace (platform) | Workspace | Enforced at |
|---|---|---|---|---|
| `enabled` (availability) | ✓ | ✓ | ✓ | worker claim, publish, build |
| `allowedModules` (key prefix; core/flow/automations always allowed) | ✓ | ✓ | ✓ | publish, every step |
| `blockedCapabilities` | ✓ | ✓ | ✓ | publish, every step |
| `maxActiveRules` | ✓ | ✓ | ✓ | publish/activate |
| `minScheduleIntervalMinutes` (largest wins) | ✓ | ✓ | ✓ | publish |
| `maxStepsPerWorkflow` | ✓ | ✓ | ✓ | publish |
| `maxConcurrentSteps` | ✓ | ✓ | ✓ | worker claim (may overshoot by one claim batch, ≤5) |
| `aiStepsPerDay`, `messageStepsPerDay` (UTC day, dispatched steps) | ✓ | ✓ | ✓ | every step |
| `allowedChannels` | ✓ | ✓ | ✓ | publish, every step |
| `templatesEnabled` | ✓ | ✓ | ✓ | template list/clone |
| `runRetentionDays` | ✓ | — | — | hourly worker sweep |
| `builderAccess`, `publishAccess` (roles/users/departments) | — | — | ✓ | create/clone, publish |
| `lowBalanceBehavior` (PAUSE/BLOCK/FALLBACK/SKIP) | — | — | ✓ | paid step funds policy when the node sets none |
| Execution pause | ✓ | ✓ (by PLATFORM) | ✓ (by WORKSPACE) | worker claim; manual run refused (409) |
| Spending pause | ✓ (`spend_paused`) | — | `wallet_spend_controls.paused` | before reserve / inside reserve |
| Monthly budget, daily limit, max per run, per-workflow budget, warn % | — | — | `wallet_spend_controls` (billing.manage) | inside `CentralWalletService.reserve` under wallet locks |

A workspace admin cannot lift a platform-imposed pause (403 `AUTOMATION_PAUSED_BY_PLATFORM`). Every change is audited
(`audit_logs` with redacted before/after; platform changes also in the hash-chained platform audit log).
Personal workspaces follow the same rules; their free policies are unchanged and paid steps need normal allowances.

## 4. Pauses: what happens to work (DEC-250)

Execution pause (global, platform-per-workspace, or workspace):
- READY steps stay queued; the worker does not claim them (`claim` SQL joins `automation_controls`).
- A step already RUNNING finishes its current attempt (a provider call in flight cannot be recalled); its hold
  settles normally.
- WAITING steps keep waiting; matching events and timeouts are still recorded; the next step queues.
- New events still create runs (queued); manual "Run now" is refused with 409 `AUTOMATION_EXECUTION_PAUSED`.
- Run deadlines keep counting; a long pause can expire runs (`EXPIRED`).
- Reconciliation continues: hold expiry, `reconcile()`, delivery resolution and refunds are not paused.

Spending pause: only paid reservations are refused (`SPEND_PAUSED`); the node's funds policy (or the workspace
default) decides PAUSE/BLOCK/FALLBACK/SKIP. Free and service-metered work continues. Previously incurred cost keeps
settling.

## 5. State and metric definitions (DEC-254)

- Window: `from`/`to` are local dates in `tz` (IANA; default workspace time zone), inclusive; ISO instants also
  accepted; max 400 days. Runs and holds are bucketed by local day of `created_at`.
- Wallet budgets, daily limit, per-workflow budget and quotas use **UTC** calendar day/month (central owner
  convention); reported separately as `budget.window = 'UTC month'`.
- `spent` = committed − refunded of COMMITTED holds reserved in the window; `refunded` = refunded amount;
  `pending` = amount of still-HELD holds ("pending reconciliation"); `stepsInReview` = steps with billing REVIEW.
- `blocked` = runs whose `failure_code` or `paused_reason` is a governance/funds code (`GOVERNANCE_BLOCK_CODES`).
- `successRate` = succeeded / all runs in the window (open runs included in the denominator).
- Duration p50/p95 over finished runs (`finished_at − started_at`).
- Currency: every money figure is grouped by the hold's currency (one wallet currency per workspace today;
  multi-currency wallets are not supported, so mixed currencies cannot occur within a workspace).
- Restricted fields: without billing.view the response omits `spend`, `budget`, `allowances`, `perWorkflowSpend`,
  `moduleSpend`, `perRunSpend`, run `charges` and `transactions`, and lists them in `restricted`.
- Retention: `retentionCutoff` is returned when set; history before it is gone (holds and ledger are kept).

## 6. Reconciliation query (approved report)

Per hold `h` (scope AUTOMATION, reserved in the window):

```
h.committed_minor = SUM(wallet_transactions.amount_minor WHERE direction='DEBIT'  AND reference LIKE 'hold:' || h.reference || ':%')
h.refunded_minor  = SUM(wallet_transactions.amount_minor WHERE direction='CREDIT' AND reference IN ('refund:<key>:CASH|PREPAID|PROMO' for each key in h.metadata.refundKeys))
dashboard spent   = SUM(h.committed_minor - h.refunded_minor) per currency  ==  ledger debits - refund credits
```

`GET /workspaces/{ws}/automations/reconciliation` returns both sides per currency, `matches`, and
`CentralWalletService.reconcile()` issues for these holds. Platform: `GET /platform/automations/finance` (customer
charges, refunds, pending per currency; provider cost and margin are reported as **not recorded** — no automation
step records a provider cost, paid platform channels being blocked by DEC-215).

## 7. Templates (DEC-251)

- Built-ins (GLOBAL, created once, editable/archivable by Super Admin): `builtin.overdue_escalation`,
  `builtin.approval_reminder`, `builtin.low_balance_alert`.
- Save-as-template turns workspace ids (user, department, project, status, list, report, recipients `memberIds`,
  `teamIds`, `roleKeys`, `userIds`, project/department scope) into placeholders; drops privileged fields (secret,
  token, password, api key, credential, connection, webhook/callback URL, endpoint). Variables stay.
- Clone → placeholder values shape-checked, then every id checked against the destination workspace
  (`REFERENCE_NOT_IN_WORKSPACE` → 400), unknown capabilities → 409; result is a private DRAFT owned by the caller.
  Publish re-validates capabilities, entitlements and policy.

## 8. Testing Studio (DEC-253)

Same parser, graph rules, condition evaluator, variable resolver and registry as the worker. Inputs: sample values or
a real task the caller may read (redacted before use), scenario time, wait outcomes. Output per step: WOULD_RUN /
WOULD_SKIP / NOT_REACHED / WOULD_FAIL / WOULD_PAUSE / WOULD_NOT_RUN, resolved (redacted) input, simulated outputs,
pricing from the read-only quote, funds refusal from the read-only spend summary, recipient preview; branches, skipped
steps, cost by currency, and a `fingerprint` (same definition + input + time ⇒ same fingerprint) for replay.
Everything runs inside `runSimulated`: any write to the outbox, notifications, wallet or worker throws
`SIMULATION_SIDE_EFFECT_BLOCKED`. Limits: business-hours delays are not applied; sub-workflows are not expanded.

## 9. Verification

See `.ai/PROGRESS.md` (2026-12-07) for commands, exit codes and counts. Fixtures for Part 8:
`backend/test/e2e/automation-governance-postgres.e2e-spec.ts` (sandbox paid capability `test.action.gov_paid`,
`branching()` workflow, `snapshot()` side-effect comparator, `setWs`/`setPlatform` helpers),
`backend/test/unit/automation-governance.spec.ts`.

## 10. Deep links

Web: `/automations/templates`, `/automations/history`, `/automations/settings`, `/super-admin/automations`,
run detail side panel from history; billing: `/billing`, `/billing?transaction=<id>`, recharge
`/billing?action=recharge`. Mobile: automations list footer "Recent runs".

## 11. Remaining blockers for Part 8

- AUTO-BLK-001 / DEC-215: Central Wallet approval; paid platform channels stay blocked; provider cost/margin cannot
  be shown until a provider cost is recorded.
- Business-hours delays and sub-workflows are not simulated (labelled in results).
- `maxConcurrentSteps` may overshoot by one claim batch.
- Mobile has read-only history/deliveries; templates/controls/testing on mobile are contract-only (fetchers + schemas).
