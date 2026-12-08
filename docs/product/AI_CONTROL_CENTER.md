# AI Management & Control Center

Super Admin pages and workspace settings for running the [Intellix AI Engine](AI_ENGINE.md): keys, models, routing,
who may use which feature, quotas, money (USD, INR, credits, add-ons), prompts, logs and live tests.

Status (2026-12-03): backend, migrations `20261215000000_ai_control_center` and `20261216000000_ai_billing_engine`, Super Admin
pages, read-only workspace AI usage & billing and tests complete. Verified against a local OpenRouter stand-in only; not yet run against the real OpenRouter service (see
AICC-001 in `.ai/KNOWN_ISSUES.md`). No payment gateway: add-ons are approved by hand.

Code: `backend/src/modules/ai/management/`, `backend/src/modules/ai/core/ai-hooks.ts`;
web `web-frontend/src/components/admin/pages/ai-*.tsx`, `components/admin/ai/shared.tsx`,
`components/settings/WorkspaceAiControl.tsx`, `lib/admin/ai-control.ts`.

---

## 1. Where it plugs into the engine

The engine calls an optional `AI_CONTROL_HOOKS` provider (`AiControlHooksService`). Without it the engine behaves as
before; with it every request also goes through:

| Step | Hook | What it does |
| :--- | :--- | :--- |
| Access | `checkFeature` | Feature policies (below). Also used by `availability()`, so Tasks/Ideas/Reports screens show the reason before anyone clicks |
| Models | `route`, `disabledModels` | Per-feature primary + fallbacks, routing profile, price ceilings, output cap, provider only/ignore; switched-off models are skipped |
| Reservation | `reserveChecks` (inside the ledger's per-workspace advisory lock) | Quotas, then credits |
| Refusal | `refused` | Budget-exhausted alerts |
| Completion | `settle` | One credit debit per request; budget and soft-quota alerts |
| Success | `capture` | Redacted previews, only when switched on |

## 2. Super Admin pages (`/super-admin/ai/*`, platform `ai.read` to view, `ai.manage` to change)

| Page | Contents |
| :--- | :--- |
| Overview | Month-to-date spend (USD, INR when a rate exists), requests, workspaces, platform budget, open alerts, configuration counts, global switch |
| API Connections | Key state with a live check (OpenRouter `/key` and `/credits` where the key may read it), rotate (new key must pass a live check first; the old key stays otherwise), disable/enable, request health (last hour/day), catalog sync status, key history (masked hints only) |
| Models | Synced catalog with live prices, switch on/off, "added" (the engine allow-list), tier, label, notes, 30-day use per model, price history; per-feature routing; default and fallback models |
| Feature Controls | Global kill switch; allow/deny rules per feature group or feature for every workspace, a plan, a module, a workspace, a role or a person; "Check a person" shows what one member gets and which rule decided |
| Usage & Costs | Date range and workspace filter; spend, requests, success rate, cost per success, tokens in/out/reasoning, audio minutes, p95 latency; daily spend chart; breakdowns by workspace, member, model, feature, provider; estimated vs actual; alerts; exchange rate, budgets, alert thresholds, markup |
| Limits & Plans | Quotas; AI per plan (in plan or not, credits vs budget, monthly included credit, trial credit and length); add-on packs; add-on requests to approve or reject; credit accounts with their ledger and manual adjustments |
| Prompt Templates | Every template, its versions (built-in and published), draft editor with variable checks, publish, activate, roll back; playground on up to three models side by side with optional JSON Schema validation |
| Request Logs | Every request, refusal and failure with model, provider, tokens, cost (USD, INR, charged credit), latency and redacted previews when kept; error diagnostics grouped by code and model; privacy, retention, retries and timeouts |
| Testing | Live checks with the platform key: key, catalog, text answer, structured answer validated against a schema, speech-to-text on a generated one-second tone. Each call is a real request in the ledger |

Every change asks for a reason and is written to the hash-chained platform audit log.

## 3. Workspace view (Settings → AI usage & billing) — read-only

Since 2026-12-03 (DEC-108) workspaces do not configure AI. Owners and admins (`ai.manage`) and anyone with
`billing.view` see: billing mode and allowance, credit balance (USD, INR at the current rate), charges this month,
requests and voice minutes left, every limit with what is left and when it resets, charges by feature, member and day
(filters: dates, member, feature), activity log, credit transactions, AI invoices (PDF from Billing) and which features
are available. They can export CSV and ask for more credits, a higher limit or an add-on pack. Provider costs, prices,
markups, keys, models, prompts and rules are never returned to workspaces (`RedactAiInternalsInterceptor`). Workspace
write endpoints answer `403 AI_MANAGED_BY_PLATFORM`; Super Admin sets the same things under Workspace management.

## 4. Rules

**Feature policies.** The most specific matching rule decides: scope first (person > role > workspace > module > plan >
everyone), then how narrowly it names the feature (`ideas.ai_voice` > `ideas` > `*`); between equals DENY wins; no rule
means allowed. Platform rules are decided first; workspace rules only take away.

**Limits.** Measures: requests, spend (USD), tokens, audio minutes; per UTC day or month; for each workspace, a plan, one
workspace, a role or a person; per member or the workspace total (role and person limits always count one member);
HARD refuses (`AI_QUOTA_EXCEEDED`, or `AI_BUDGET_EXCEEDED` for spend), SOFT only alerts; optional alert percentage.
Every applicable limit is checked under the workspace lock, so parallel requests cannot pass a limit together. Tokens
are only known afterwards, so a token limit refuses once it has been used up.

**Credits.** A workspace pays with credits when its plan says so or an administrator sets it. Buckets are used in order
included → trial → purchased. Included credit is granted per month (unused credit expires; a raised allowance tops up
the difference the same month); trial credit is granted once and expires. A request on the platform key is refused
(`AI_CREDITS_EXHAUSTED`) when balance minus running reservations cannot cover its estimate. Each finished request is
debited once at provider cost plus markup (rounded up to the nano); the ledger's unique `request_id` makes a second
debit impossible. When OpenRouter later reports a different cost, upkeep adds one correcting adjustment. Requests on a
workspace's own key never use credits. Every grant and adjustment carries an idempotency key.

**Add-ons.** Packs (credit, price, currency, status). A workspace owner requests one; a platform administrator
approves after confirming payment outside the app. Approval changes the status and grants the credit in one
transaction; a second approval gets `409`.

**Money.** All amounts are stored in USD nanos. INR uses the rate in force when each request ran (`ai_fx_rates`); a new
rate never rewrites history, and without a rate INR is shown as unknown, never guessed. Prices are snapshotted on every
catalog sync when they change.

**Privacy.** Prompt and answer text are not stored. Optional redacted previews (keys, secrets, e-mail addresses, long
numbers removed) are kept for 1–90 days. Request log rows are deleted after 90–3650 days (credit entries keep their own
amounts).

**Alerts.** Budget thresholds and exhaustion, low and exhausted credits, quota thresholds and refusals, unavailable or
switched-off models in use, a rejected key, a low OpenRouter limit. One open alert per condition; closed automatically
when the condition clears (models, key, credits).

## 5. Upkeep

`AiControlSchedulerService` every 30 minutes (`AI_CONTROL_JOBS_INTERVAL_MS`, off in tests unless `AI_BACKGROUND_JOBS=true`)
or on demand (`POST /platform/ai/control/upkeep`): delete expired previews and old log rows, record price changes, correct
credit debits after cost reconciliation, check models and the key.

## 6. Data (migration `20261215000000_ai_control_center`, additive)

`ai_control_settings`, `ai_feature_policies`, `ai_limit_policies`, `ai_feature_routes`, `ai_model_overrides`,
`ai_price_snapshots`, `ai_fx_rates`, `ai_plan_allowances`, `ai_credit_accounts` (CHECK: no negative bucket),
`ai_credit_entries` (unique request id and idempotency key; CHECK on entry types and usage sign), `ai_addon_plans`,
`ai_addon_orders`, `ai_alerts`, `ai_key_events`, `ai_request_payloads`, `ai_test_runs`; column
`ai_platform_settings.api_key_disabled_at`. Rollback statements are at the end of the migration.

## 7. API

Platform: `/api/v1/platform/ai/control/…` — overview, kill-switch, settings, fx-rates, connection (+ key, key/state,
history), models (+ sync, defaults, prices, `:provider/:name`), routes, policies, explain, limits, plans, addons,
addon-orders (+ decision), credits (+ adjust, options), usage (+ breakdown), requests, errors, alerts (+ acknowledge),
upkeep, tests (+ smoke), playground. Workspace: `/api/v1/workspaces/:id/ai/control` (+ my-limits, explain/:userId, rules,
limits, usage, usage/breakdown, requests, credits, addons, addons/request, addons/orders/:id/cancel, alerts/:id/acknowledge).
55 paths in `contracts/api/openapi.json`.

## 8. Tests

- `backend/test/unit/ai-control-center.spec.ts` (16): policy precedence, workspace-cannot-re-allow, limits and periods,
  credit split and markup rounding, INR without a rate, price ceilings, redaction, settings bounds, the smoke-test WAV.
- `backend/test/e2e/ai-control-center.e2e-spec.ts` (37, PostgreSQL, OpenRouter stand-in): access control, key
  rotation/rejection/disable, kill switch, catalog and price history, routes with fallback, ceilings, provider rules and
  switched-off models, unavailable-model alerts, plan/module/role/user policies and AI Ideas screens, workspace isolation,
  request/cost/audio quotas, soft limits, budget exhaustion and alerts, credits (refusal at zero, idempotent adjustments,
  markup, duplicate-debit protection, concurrency, monthly and trial grants, add-on approval race, cost correction,
  workspace keys), analytics totals vs ledger, historical INR, redacted previews and retention, workspace-scoped analytics,
  error diagnostics, smoke tests, failing smoke step, playground comparison and validation, overview.
- `web-frontend/tests/unit/ai-control-center.test.ts` (4): money formatting, date ranges, limit payload.

---

## 9. AI Pricing & Billing Engine (migration `20261216000000_ai_billing_engine`)

**Sidebar.** Overview, API Connections, AI Models, Feature Management, Workspace Management, Usage & Analytics,
Limits & Quotas, AI Pricing & Billing, Prompt Templates, Request Logs, Testing & Diagnostics.

**Customer charge.** `charge = (cost × (1 + markup), rounded up to the nano + fee if the request succeeded) × feature rate`,
rounded up. Markup in basis points, fee in USD per successful request, feature rates per feature or group
(`ideas.ai_voice` beats `ideas` beats `*`). A workspace may override each field; its own feature rates win over the
platform's for every feature they cover. The charge is stored on the request (`ai_requests.charged_nanos`, `billing_mode`)
and on its ledger entry with the rule used (markup, fee, rate), so later price changes never rewrite history.

**Billing modes** (per plan through "pay with credits", or per workspace): CREDITS (prepaid: included → trial →
purchased, refused at zero), USAGE (postpaid: one POSTPAID ledger entry per request, prepaid balance untouched, a usage
invoice per month and currency), BUDGET (included in the subscription, not charged) and FREE. `unlimited` skips
platform-wide and plan quotas and credit checks; limits set for the workspace still apply.

**Ledger.** Append-only (trigger). Entry types: INCLUDED/TRIAL grants and expiries, ADDON_GRANT, REQUEST_GRANT,
ADJUSTMENT (manual and cost corrections), USAGE (one per request, unique) and REFUND (one per usage entry, unique
`refund_of`; prepaid charges go back to their bucket, postpaid ones are credited on the bill). No negative balances
(CHECK); every grant carries an idempotency key; retries inside one request are one request.

**Quotas.** Measures: requests, charges (USD), provider cost (USD), tokens, input tokens, output tokens, voice minutes.
Periods: day, week (Monday), month (optional reset day 1–28), year, all UTC. Refusals say when the quota resets
(`resetsAt`); provider-cost refusals do not show amounts.

**Requests and invoices.** Workspaces ask for credits (amount, optional payment reference) or a higher limit (one of
their limits, the new value). A platform administrator approves once (`409` on a second decision): credits are granted
and, with an amount, a PAID invoice is issued in the normal invoice series; a limit increase creates a workspace-scoped
limit and exempts the workspace from the wider one (`limitExemptions`). Add-on approvals also issue a PAID invoice.
Usage invoices add up a month's POSTPAID entries (INR at each request's historical rate) and are issued OPEN with a 15-day
due date. No payment gateway.

**Analytics.** Provider spend (platform key), charges, refunds, revenue, profit and margin; retried, failed and fallback
requests; latency per model; active workspaces and members; trends by day, week, month or year; month-end forecast and
use of the platform budget; CSV export of requests, workspaces, members, features, models and credit entries (formula
cells neutralised).

**Notifications.** `ai.usage_warning`, `ai.limit_reached`, `ai.credits_low`, `ai.credits_exhausted`, `ai.credits_added`,
`ai.billing_request_decided` and `billing.invoice_issued` go to the workspace owner.

**Per-feature generation settings** on routes: temperature, reasoning effort (none/low/medium/high), timeout and retries.

**API (new).** Platform: `workspaces`, `workspaces/:id` (+ `settings`, `key`, `rules`, `limits`), `billing-requests`
(+ `:id/decision`), `billing/usage-invoice`, `credits/refund`, `analytics/{financials,trend,forecast,export}`.
Workspace: `/workspaces/:id/ai/billing` (+ `usage`, `activity`, `credits`, `invoices`, `requests`, `requests/:id/cancel`,
`export`).

**Tests.** Unit `ai-billing-engine.spec.ts` (windows, reset days, charge formula, rate precedence, exemptions,
forecast, redaction, CSV); E2E (in `ai-control-center.e2e-spec.ts`): charge formula and hidden costs, workspace pricing,
refund once and append-only ledger, postpaid billing and usage invoice with PDF, unlimited, credit request approval with
invoice and notification, limit increase exemption, weekly input-token quota with reset time, CSV exports, forecast and
trends, plus read-only refusals; web `ai-billing.test.ts`.

---

## 10. Feature switches, platform alerts and live usage (2026-12-03)

**Switches.** The Task Creator has four features: `tasks.ai_draft`, `tasks.ai_voice`, `tasks.ai_assist.improve` (description
improvement: improve, expand, shorten, grammar, translate) and `tasks.ai_assist.breakdown` (subtasks and checklists). A rule on
`tasks.ai_assist` covers both help features. Two switches cut across groups: `voice` (every speech-to-text feature:
`tasks.ai_voice`, `ideas.ai_voice`, `reports.ai_voice`, `audio.*`) and `insights` (`reports.ai_summary`, `reports.ai_analysis`).
They work wherever a feature rule does (policies, limits, rates, routes, `disabledFeatures`), rank like a group, and lose to a rule
on a single feature. The catalogue lists them after the groups with `crossGroup: true`; workspace views leave them out. The Task
Creator context returns `features.{draft,voice,improve,breakdown}` and the dialog hides parts that are off.

**Platform alerts.** Requests on the platform key report problems as they finish: `AI_KEY_INVALID` opens `KEY_PROBLEM`,
`AI_PROVIDER_CREDITS` opens `PROVIDER_LOW_CREDITS`, and provider failures (unavailable, rate limited, rejected, model unavailable,
timeout, network) open `PROVIDER_FAILURES` once at least `providerFailureThreshold` (default 5) requests failed in 15 minutes and
they are at least half of the requests. A later success closes key and outage alerts. When a platform alert opens (or reopens),
active platform administrators whose role has `ai.read` or `ai.manage` and who have an e-mail address get one e-mail through the
transactional e-mail service (`adminAlertEmails`, default on; AI pricing & billing → Alerts and markup).
`GET /platform/ai/control/alerts/summary` returns `{ open, critical }` for the sidebar count next to AI Overview.

**Live usage.** While a tab is visible: AI overview, usage totals, daily spend, breakdowns, financials, open alerts and the request
log refresh every 20 s; the sidebar count every 30 s; the workspace AI usage & billing page (summary, usage, activity, credit
transactions) every 30 s. Hidden tabs do not poll; returning to a tab refreshes at once.

