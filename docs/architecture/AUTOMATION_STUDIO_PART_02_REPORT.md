# Automation Studio — Part 02 Report

Status: **built and verified locally, not deployed** (brief: do not deploy, send no real messages). Decision DEC-302. Branch `feat/automation-studio-redesign`. Architecture: `AUTOMATION_STUDIO_FINAL_ARCHITECTURE.md`.

## 1. What was built, against the brief

| Brief § | Delivered | Notes |
|---|---|---|
| 2 WhatsApp actions | "Send WhatsApp template": sender (workspace WhatsApp Cloud numbers only), approved synced templates (authentication templates excluded), per-parameter mapping (rule value or fixed text, optional fallback), live WhatsApp-style preview, recipients, timing via Wait/delay | Sender and template re-checked at publish, activation and every send. Session messages, media headers and buttons: **not offered** (the existing sender sends body parameters only; no 24-hour session tracking exists in Intellix.Bot) |
| 3 Recipients | Task assignees/creator, department manager, project manager, idea author, approval requester, current approvers, rule owner, specific people, whole team | Resolved at run time, active members only, no fallback recipients, team audience preview, cap per action, per-person hourly limit. CRM recipients (contact, agent, conversation owner): **not available** (no CRM here) |
| 4 Template mapping | Compact `{{n}} → value` rows, preview, validation of count, empty values, approval state; block with exact reason when a template or sender changes | Never switches template or sender |
| 5 Notifications | In-app (+ optional push), email (workspace SMTP), WhatsApp; title, message, priority, link; respects user preferences (engine) | Delivery schedule: use Wait or the rule delay |
| 6 Intellix.Bot bridge | Tasks, ideas and approvals stay with their domain services; the task/idea/approval examples work natively | The IntellixAPI ↔ Intellix.Bot bridge is not in this repository; CRM/WhatsApp-inbox/commerce items are listed as unavailable with the reason |
| 7 Integrations and webhooks | Registry contract for integration triggers/actions; incoming signed webhooks; outgoing webhooks with credentials, headers, JSON mapping, response value, SSRF guard, circuit breaker | Registry has no live third-party contributor yet (contract tested with a fixture integration) |
| 8 Gallery | All 19 examples, by category, with integrations, trigger, conditions, actions, requirements; 11 usable, 8 shown locked with the reason; "Use example" makes an editable switched-off draft | |
| 9 Testing | Sample values, real record (read only), JSON; condition results with explanations; filled values; missing-value and configuration warnings; recipient counts, WhatsApp preview and estimated messages; stored as TEST runs | Runs inside `runSimulated`: no outbox, notification, wallet or worker boundary can be crossed |
| 10 Run history | Filters: rule, result, trigger, action, dates, run id, live/test; timeline with conditions, version, steps, attempts, delivery status per channel, billing reference, redacted values; retry and reconcile controls | Successful steps never replay; unknown outcomes need a person |
| 11 Analytics | Runs by result, success rate, average duration, most-used rules, top failure reasons, actions by type, messages initiated vs delivered per channel, charged amount | Real data only; automation success and delivery success are separate |
| 12 Billing and limits | Plan limits `automations_max`, `automations_active_max`, `automation_runs` (monthly, atomic), `automation_actions_max`, `automation_premium`, `automation_condition_groups`; studio shows usage and links to plans | No prices in code; no charge for runs or dry runs; messages never charge the platform wallet (DEC-215). Run-history retention is a platform setting, not a plan limit |
| 13 Protection | Event dedupe, action idempotency keys, cooldown, per-rule and per-workspace limits, per-recipient limit, chain depth, self-trigger and cross-rule cycle stop, retry limits, webhook circuit breaker, WhatsApp receipts forward-only | Fixed a pre-existing bug: a late "sent" receipt could move a delivered message back to "sent" |
| 14 Admin | Super Admin → Automations: kill switch, trigger/action availability, limits, retention (incl. run now), queue health, failing workspaces, failure reasons, messaging-connection health, usage, gallery list; audited with a reason | Aggregates only |
| 15 UI | All of the above in the existing design system; advanced settings collapsed; phone and tablet checked | No canvas |

## 2. Test results (2026-12-08, local only)

| Check | Exact outcome |
|---|---|
| Backend `tsc --noEmit` (src + tests) | 0 errors |
| Backend ESLint, `src/modules/automations` | 0 problems (after Prettier formatting) |
| Backend unit (`jest --testPathPattern=test/unit`) | 69/70 suites, 746/747 tests. `automation-quick-rules.spec.ts` 31/31, `automation-part2.spec.ts` 61/61. The one failure, `multi-workspace-rbac-hr.spec.ts`, is pre-existing and unrelated (QR-005) |
| Web `tsc`, `npm test`, `next build` | 0 errors; 213/213; build passes |
| Mobile `tsc`, part8 contract suite, permission drift | 0 errors; 91/91; 306 keys match |
| Migrations on the disposable test DB | `20270112000000_automation_studio_part2` applied |
| Part 1 API scenarios | 20/20 (previous run, unchanged engine paths) |
| Part 2 API scenarios (local API, test DB, local HTTPS receiver, fake WhatsApp fixtures) | **36/36**, plus revoked-sender activation refused (1/1) |
| Browser (built web) | Gallery (usable and locked); WhatsApp editor with mapping and preview; dry run on a 375 px phone with WhatsApp preview; Run history Insights; run timeline Retry → confirm → Succeeded; Super Admin policy: kill switch off and on, both audited with the reason |

Part 2 API scenarios (all passed): credential stored and never returned; webhook rule publishes; secret issued once and not readable later; signed call accepted; replayed delivery creates no second run; wrong signature 401; old timestamp 401; schema mismatch 422; condition skips small order; unknown endpoint 404; one run per delivery; webhook values reach the action; outgoing webhook delivered once with bearer credential and idempotency key; quoted text safely encoded in JSON; response value kept; plain http refused; 4xx fails without automatic retry; person retries and exactly one more call is made; timeout marked UNKNOWN and not retried; retry without reconciling refused; mark done after checking; email refused without the workspace's email connection; editor lists only this workspace's senders and approved templates; another workspace's sender refused; dry run shows the WhatsApp preview and sends nothing; dry run stored as test run; wrong template value count refused; valid WhatsApp rule publishes switched off; analytics from real runs; plan usage reported; Super Admin overview refused for a non-admin (403).

Brief tests mapped: **A** (Part 1 browser run, plus WhatsApp template selection here), **B** (dry runs, Part 1 and here), **C** (other-workspace sender, revoked sender, no permission (unit), cross-workspace (Part 1 API)), **D** (replay and duplicate delivery API; worker restart, provider failure, duplicate and out-of-order receipts in unit tests), **E** (AND/OR, ordered actions, delay, pause with pending actions, versions (Part 1); disconnected integration, cycle protection, quota (unit)), **F** (desktop, 768 px, 375 px, keyboard picker, labels, empty and loading states, invalid configuration, unsaved changes, persistence (Part 1); new screens here).

**Not run**: PostgreSQL e2e suites (`test/e2e`); a real WhatsApp send or Meta receipt webhook (no real accounts, per the brief); a live quota exhaustion through the API (unit-tested with an atomic counter); load testing.

## 3. Changed files (Part 2)

Backend: `modules/automations/{automations.module.ts, controllers/automation-webhook.controller.ts, controllers/platform-automations.controller.ts, controllers/automations.controller.ts, domain/{catalog,definition,examples,registry}.ts, dto/automation.dto.ts, services/{automation-actions,automation-policy,automation-rules,automation-runtime,automation-webhooks}.service.ts}`, `events/automation-origin.context.ts` (rule chain), `integrations-hub/messaging/whatsapp-cloud.service.ts` (forward-only receipts), `notifications/services/notification-engine.service.ts` (template and values from the rule), `saas/core/{catalog,entitlements.service}.ts` (limits), `saas/platform/platform-permissions.ts`, `prisma/schema.prisma`, migration `20270112000000_automation_studio_part2`, tests `test/unit/automation-part2.spec.ts`, `test/unit/automation-quick-rules.spec.ts`.
Web: `lib/api/automations.api.ts`, `lib/automations/quick-rules.ts`, `components/automations/{message-parts,editor-parts,RuleEditor,RunHistoryTab,ExamplesTab}.tsx`, `app/automations/page.tsx`, `components/admin/pages/automations.tsx`, `lib/admin/navigation.ts`, `app/super-admin/[[...section]]/page.tsx`, `tests/unit/automation-quick-rules.test.ts`.
Contracts and mobile: `contracts/api/openapi.json` (+11 paths), `mobile-frontend/src/api/generated/openapi.ts`.

## 4. Screenshots

`automation-studio-part02/`: `01-example-gallery.jpg`, `02-whatsapp-action-editor.jpg`, `03-test-result-whatsapp-phone.jpg`, `04-run-history-insights.jpg`, `05-run-timeline-retry.jpg`, `06-super-admin-policy.jpg`. Part 1: `automation-studio-part01/`.

## 5. Remaining blockers and unsupported features

- CRM, WhatsApp inbox (incoming messages, conversations, keywords, delivery-failure events), commerce: need the IntellixAPI bridge contract; locked in the catalog and gallery.
- WhatsApp session (free-form) messages, media headers and template buttons: the existing sender path carries body parameters only.
- Registry has the contract but no live contributor (Google Calendar or MCP actions could be first).
- Super Admin cannot edit gallery entries (built-in list); "Manage template gallery entries" is read-only.
- Circuit breaker state is per process (resets on restart).
- Mobile app has no Automations screens.

## 6. Deployment and rollback checklist

1. Owner approval (brief says not to deploy).
2. Push branch; merge into the deploy branch.
3. `infrastructure/deploy/deploy-backend.sh` (backup, `prisma migrate deploy`: `20270111…`, `20270112…`, both additive).
4. Check `API_PUBLIC_URL` on the server (already used for WhatsApp webhooks) so webhook URLs shown in the editor are correct.
5. Promote the web build; check `/automations`, Super Admin → Automations.
6. Rollback: redeploy the previous backend and web; or switch automations off in Super Admin. Do not drop tables without the owner.
