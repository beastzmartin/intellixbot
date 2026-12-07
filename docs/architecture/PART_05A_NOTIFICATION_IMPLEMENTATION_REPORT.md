# Part 5A — Universal Notification Management: implementation report (increment 1)

Date: 2026-12-06. Branch `feat/notifications-5a` (worktree `/Users/muzammil/Documents/tms-notifications-5a`), cut from `feat/gcal-import` @ `90beb25` (= `feat/mobile-app` @ `644cebd` + Automation Studio Parts 1–4 + Google Calendar import).

**Status: PARTIAL.** Phase A (audit) is complete. The owner chose to do the security and reliability gaps first; this report covers those. Most other Part 5A requirements already existed before this work (see §2); the rest are listed in §9 with what blocks them. Part 5A is **not** complete against its acceptance criteria (§10).

## 1. Owner decisions taken for this increment (2026-12-06)

| Question | Decision |
| --- | --- |
| Where to build | New worktree and branch `feat/notifications-5a`; the shared app folder had 158 uncommitted files from other sessions and another agent active. |
| Automation Studio Part 5 does not exist (latest is Part 4) | Integrate with the Part 3/4 runtime and the existing notification event registry; mark Part-5-dependent items BLOCKED. |
| Scope first | Security + reliability gaps. |
| Billing for notifications | Record usage and billing owner only; no wallet charges until a price policy is approved. |

## 2. Repository audit (Phase A) and disposition

Every finding was checked against the code on this branch.

### Already implemented before Part 5A (reused, not rebuilt)

| Part 5A requirement | Where it lives | Evidence |
| --- | --- | --- |
| Central pipeline: event → policy → recipients → preferences → routing → template → queue → provider → result → audit | `backend/src/modules/notifications/services/notification-engine.service.ts` (`dispatch`), `notification-policy`, `notification-recipient`, `notification-template`, `notification-delivery`, `notification-audit` services | `docs/architecture/NOTIFICATION_MANAGEMENT_SYSTEM.md`, `docs/product/NOTIFICATION_ENGINE_V2_REPORT.md` |
| Typed event registry (~110 events across tasks, projects, approvals, HRMS, attendance, reports, workspace, billing) | `notifications/constants/notification-event-registry.ts` | 2,521 lines |
| Transactional outbox, durable PostgreSQL delivery queue, backoff, dead-letter, stale-lock recovery | `events/services/outbox.service.ts`, `notification-delivery.service.ts` | existing suites |
| Platform → workspace → rule → personal policy precedence; quiet hours (IANA), digests, consent ledger, mutes, acknowledgement | `notification-policy.service.ts`, `NotificationConsent`, `NotificationQuietHours`, `NotificationMute` | V2 report |
| Hierarchy-aware recipients resolved at delivery time (assignee, creator, project owner/manager, department heads, reporting/skip-level manager, teams, permission groups, clients) with exclusions and preview | `notification-recipient.service.ts`, `notification-audience.service.ts` | V2 report |
| Access recheck right before sending (account active, workspace/org active, membership, private resources) | `NotificationRecipientService.canUserAccessNotificationTarget`, called in `executeSingleDelivery` | code |
| Templates with versions, HTML escaping, WhatsApp template lock | `notification-template.service.ts` | code |
| Platform SMTP (primary + fallback), IntellixAPI WhatsApp, Web Push (VAPID), FCM; encrypted credentials | `notification-provider.service.ts`, `smtp-transport.service.ts`, `push-transport.service.ts` | code |
| Workspace-owned WhatsApp Cloud API and SMTP, template sync, signed webhooks with monotonic statuses and duplicate suppression, STOP/START consent, routing with optional platform fallback | `backend/src/modules/integrations-hub/` | `docs/product/INTEGRATIONS_HUB.md` |
| Web and mobile inbox (views, filters, mark read, archive, snooze, mute, acknowledge, realtime + reconnect) | `web-frontend/src/app/notifications/page.tsx`, mobile notifications feature | V2 report |
| Workspace admin and Super Admin notification management screens | `web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx`, `components/admin/pages/notification-management.tsx` | code |
| Automation Studio "Send notification" action through the central engine | `automations/foundation/core-capabilities.ts` (`notifications.action.send_notification`), `automations.service.ts` (`SEND_NOTIFICATION`), registered in the Studio runtime by `runtime/task-action-executors.ts` | code |

### Gaps found and their disposition

| # | Finding | Severity | Disposition |
| --- | --- | --- | --- |
| G1 | Workspace SMTP checked the host's DNS answer, then connected **by name**: a second DNS answer could point the socket at an internal address (DNS rebinding) | High | **Fixed** (§3.1) |
| G2 | IPv4-mapped/compatible IPv6 in hex (`::ffff:7f00:1`, `::ffff:a9fe:a9fe`) passed the private-address check | High | **Fixed** (§3.1) |
| G3 | Any port 1–65535 accepted for customer SMTP (could reach Redis, SSH, etc. on public hosts) | Medium | **Fixed**: 25/465/587/2525 only (§3.1) |
| G4 | An SMTP or WhatsApp **timeout after the message was handed over** was retried by the worker, so the recipient could get the message twice | High | **Fixed**: new `UNKNOWN_OUTCOME` state, no retry, no fallback (§3.3) |
| G5 | SMTP reported any timeout as ambiguous, including timeouts before the message was sent (which are safe to retry and to fail over) | Medium | **Fixed** (§3.3) |
| G6 | Consent was checked only when the delivery was queued; an opt-out during quiet-hours deferral or retry did not stop it | High | **Fixed** (§3.2) |
| G7 | Reminders/overdue/pending notices were sent even if the task had been completed or the approval decided while the delivery waited | Medium | **Fixed** for tasks, approvals, projects (§3.2) |
| G8 | No provider capability descriptors: clients could not tell what each provider really supports | Medium | **Fixed** (§3.4) |
| G9 | No record of who bears the external cost of a message | Medium | **Fixed** as usage reporting only (§3.5) |
| G10 | Studio "Send notification" was not idempotent: a lost acknowledgement held the run for manual review | Medium | **Fixed** (§3.6) |
| G11 | No USER-scope (personal) WhatsApp/SMTP | — | Not built (§9) |
| G12 | IntellixAPI template discovery, sender listing and status webhooks are undocumented | — | **BLOCKED** (§8) |
| G13 | Platform IntellixAPI defaults include hard-coded phone-number / WABA / business IDs in `notification-provider.service.ts` seed config | Low | Recorded (known issue §67); not changed |
| G14 | `milestone.overdue` sweep files the notice under the project id (`resourceType: 'PROJECT'`) so the relevance check cannot see the milestone | Low | Recorded; the guard skips it rather than guessing |
| G15 | No overdue domain event for automations (Part 4 already recorded this) | — | Belongs to Automation Studio Part 5 (BLOCKED, §8) |

## 3. What changed

### 3.1 SMTP outbound network security (G1–G3)
- `integrations-hub/core/net-guard.ts`: hex IPv4-mapped/compatible IPv6 are decoded and checked against the IPv4 block list; `ALLOWED_SMTP_PORTS = [25, 465, 587, 2525]`.
- `integrations-hub/messaging/workspace-smtp.service.ts`: new exported `vettedAddress(cfg)` checks the port, resolves the host once, refuses internal addresses and returns the address to connect to. `testConnection` and `send` pass it as `connectAddress`. Validation refuses other ports.
- `notifications/services/smtp-transport.service.ts`: `SmtpConnectionConfig.connectAddress` — the socket opens to that address; TLS SNI and certificate verification still use the host name, so certificate checking is unchanged and never disabled.
- Development opt-in unchanged: with `INTEGRATIONS_ALLOW_PRIVATE_NETWORK=true` outside production, local stand-ins on any port are allowed (used by the E2E suite).

### 3.2 Send-time eligibility (G6, G7)
- New `notifications/services/notification-dispatch-guard.service.ts`, run by `executeSingleDelivery` after the existing access and mute checks and before quota and provider calls:
  - **Consent**: an `OPTED_OUT` row for the channel at `GLOBAL` or the delivery's workspace, with category `ALL` or the event category, suppresses the delivery (`CONSENT_REVOKED_BEFORE_DELIVERY`). In-app is never blocked. Mandatory notices are not exempt.
  - **Relevance** (`RELEVANCE_RULES`): `task.due_soon`, `task.due_today`, `task.overdue`, `task.reminder.triggered` stop when the task is deleted, archived, completed or in a DONE/CANCELLED status; `approval.pending|reminder|escalated|overdue` stop once the approval is APPROVED, REJECTED, CANCELLED, EXPIRED or WITHDRAWN; `project.overdue` stops when the project is completed, archived, cancelled or deleted; `milestone.overdue` when the milestone is closed. Lookups are scoped to the delivery's workspace and only run when the delivery's `resourceType` matches (G14). Result: `SUPPRESSED` / `EVENT_NO_LONGER_RELEVANT`.

### 3.3 Delivery lifecycle: unknown outcome (G4, G5)
- SMTP transport: `TIMEOUT` now means "the body was sent and no reply came" (timeout or dropped connection). A timeout earlier is `FAILED` with `errorCategory: 'TIMEOUT'` (retryable, may fail over). A reply code after the body (e.g. 554) is a definite `FAILED`. A failed `QUIT` after a 250 no longer turns a sent message into an error.
- Delivery worker: an EMAIL or WHATSAPP result of `TIMEOUT` sets `status = 'UNKNOWN_OUTCOME'`, `errorCategory = 'AMBIGUOUS'`, `errorCode = 'PROVIDER_OUTCOME_UNKNOWN'`; no retry, no channel fallback. The workspace delivery log shows "Outcome unknown" and offers Retry only after a confirmation that it may duplicate the message (operator decision, audited by the existing manual-retry path). The Super Admin delivery filters include the new state.
- Existing behaviour kept: workspace-channel routing already refused platform fallback after a timeout.

Lifecycle (status column is a string; no migration):

```
PENDING|SCHEDULED → PROCESSING → ACCEPTED → (SENT → DELIVERED → READ via webhook/receipt)
                               → RETRYING → PROCESSING …  (definite, retryable failure)
                               → FAILED (permanent or retries exhausted; may trigger fallback)
                               → SUPPRESSED (policy, consent, relevance, access, mute, quota)
                               → UNKNOWN_OUTCOME (provider may have sent it; manual retry only)
                               → CANCELLED | EXPIRED
```

### 3.4 Provider capability descriptors (G8)
- `notifications/constants/notification-provider-capabilities.ts`: one descriptor each for `IN_APP`, `SMTP_PRIMARY`, `WORKSPACE_SMTP`, `WHATSAPP_INTELLIX`, `WHATSAPP_CLOUD`, `WEB_PUSH_VAPID`, `MOBILE_PUSH_FCM` — channels, owner scopes, credential field **names**, config fields, auth methods, template support, the statuses it can really report and from where, webhook signing/replay protection, billing owner, readiness (`OPERATIONAL` / `PARTIAL` / `BLOCKED`) with the dependency behind each blocked capability.
- `GET /api/v1/notifications/provider-capabilities` (signed-in users; static data, no secrets or workspace state) → `{ contractVersion: 1, providers }`.

### 3.5 Usage by billing owner (G9)
- `billingOwnerForDelivery(channel, providerKey)`: `IN_APP` → `NONE`; `WORKSPACE_SMTP:*`, `WORKSPACE_WHATSAPP:*` → `WORKSPACE_PROVIDER`; reserved `USER_SMTP:*`, `USER_WHATSAPP:*` → `USER_PROVIDER`; everything else → `PLATFORM`.
- `NotificationUsageService.getBillingOwnership({ workspaceId })`: messages handed to a provider this UTC month (`ACCEPTED`, `SENT`, `DELIVERED`, `READ`, `UNKNOWN_OUTCOME`) per channel and billing owner, with unknown outcomes counted separately; `chargingPolicy: 'USAGE_RECORDED_ONLY'`.
- `GET /workspaces/:workspaceId/notifications/usage` now also returns `billingOwnership` (additive).
- No wallet is touched. Native in-app notifications stay uncharged.

### 3.6 Automation Studio notification step (G10)
- `runtime/task-action-executors.ts`: `SEND_NOTIFICATION` is registered as idempotent and passes the step's `operationKey`.
- `services/automations.service.ts`: `runStudioAction` → `executeAction` → `notificationEngine.dispatch({ occurrenceKey: 'automation:<operationKey>' })`. The engine derives every delivery idempotency key from the occurrence, so a step re-sent after a lost acknowledgement maps to the same deliveries instead of new ones. Classic (non-Studio) rules are unchanged.
- WhatsApp from automations stays refused (`BILLING_CONTRACT_MISSING`), unchanged.

## 4. Changed files

Backend
- `src/modules/integrations-hub/core/net-guard.ts`
- `src/modules/integrations-hub/messaging/workspace-smtp.service.ts`
- `src/modules/notifications/services/smtp-transport.service.ts`
- `src/modules/notifications/services/notification-dispatch-guard.service.ts` (new)
- `src/modules/notifications/services/notification-delivery.service.ts`
- `src/modules/notifications/services/notification-usage.service.ts`
- `src/modules/notifications/constants/notification-provider-capabilities.ts` (new)
- `src/modules/notifications/controllers/notifications.controller.ts`
- `src/modules/notifications/controllers/workspace-notifications.controller.ts`
- `src/modules/notifications/notifications.module.ts`
- `src/modules/automations/services/automations.service.ts`
- `src/modules/automations/runtime/task-action-executors.ts`
- `test/unit/notification-part05a.spec.ts` (new, 21 tests)

Web
- `src/components/settings/WorkspaceNotificationSettings.tsx`
- `src/components/admin/pages/notification-management.tsx`

Contracts and docs
- `contracts/api/openapi.json` (re-exported). `mobile-frontend/src/api/generated/openapi.ts` not regenerated in this worktree (no mobile `node_modules`); run `npm run generate:api` in `mobile-frontend` before merging to keep `check:api-drift` green.
- this report; `.ai/*`; `CHANGELOG.md`

## 5. Database
No schema change and no migration. `UNKNOWN_OUTCOME` is a new value of the existing string column `notification_deliveries.status`; the worker never claims it, and retention keeps it (it is not in the purge list), so it stays visible for review.

## 6. Contracts for Part 6

- **Dispatch**: call `NotificationEngineService.dispatch(ctx: NotificationDispatchContext)`; never call providers directly. Pass `occurrenceKey` when the caller can repeat itself (retries, workers, automation steps): one delivery per occurrence × recipient × channel.
- **Recipient resolution**: `NotificationRecipientService.resolveRecipients` / `resolveRecipientsDetailed` with `AudienceSpec`; resolved at delivery time.
- **Send-time checks**: access (`canUserAccessNotificationTarget`), mute, consent and relevance (`NotificationDispatchGuardService`), kill switch, quota. New reminder-type events must be added to `RELEVANCE_RULES` with the matching `resourceType`.
- **Provider capabilities**: `GET /notifications/provider-capabilities`; extend `NOTIFICATION_PROVIDER_CAPABILITIES` with any new provider. Never mark a provider `OPERATIONAL` before it is built and verified.
- **Provider results**: providers return `ACCEPTED | FAILED | TIMEOUT | CONFIGURATION_ERROR`; `TIMEOUT` must mean "may have been sent".
- **Billing owner**: provider keys `WORKSPACE_*:<connectionId>` / `USER_*:<connectionId>`; `billingOwnerForDelivery` decides. No notification wallet.
- Part 6 must not add another provider registry, delivery queue, notification billing system or credential store.

## 7. Verification (after the final code edit)

| Check | Command | Result |
| --- | --- | --- |
| Backend type check | `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p tsconfig.json` (backend) | 1 error, pre-existing and untouched: `test/unit/multi-workspace-rbac-hr.spec.ts:437` (already on `feat/mobile-app`) |
| New unit suite | `npx jest test/unit/notification-part05a.spec.ts` | **21/21 pass** |
| Related unit suites | `npx jest -w 2 --workerIdleMemoryLimit=1500MB` over `automation-advanced-graph`, `automation-runtime-units`, `automation-studio-foundation`, `integrations-hub`, `notification-engine-core`, `notification-engine-v2`, `notification-part05a`, `prompt3-notifications-rbac-outbox`, `prompt4-assignment-overrides-automation`, `realtime-notifications` | **10 suites, 164/164 pass** |
| PostgreSQL 16 E2E | `TEST_DATABASE_URL=<task_management_notif5a_test> npx jest --config test/jest-e2e.json --runInBand <suite>` | see §7.1 |
| Web type check | `npx tsc --noEmit` (web-frontend) | 0 errors |

### 7.1 E2E results (PostgreSQL 16, disposable `task_management_notif5a_test`, 54 migrations)

| Suite | Result |
| --- | --- |
| `integrations-hub.e2e-spec.ts` | **26/26** (first run 21/26: the private-address test now needs an SMTP port in its request, and its env reset did not run, which broke the later MCP tests; test updated with a `finally` and a new non-SMTP-port assertion) |
| `notification-management.e2e-spec.ts` | **5/5** |
| `prompt3-notifications-postgres.e2e-spec.ts` | **3/3** |
| `cross-tenant-security.e2e-spec.ts` | **11/11** |
| `automation-runtime-postgres.e2e-spec.ts` | **15/15** |
| `notification-engine-v2-postgres.e2e-spec.ts` | 11/12 — the failing case ("resolves selected teams and team leaders…", audience preview) fails identically on the untouched base checkout (`tms-merge-automation` @ `90beb25`): **pre-existing**, not caused by this work (known issue §67, N5A-008) |
| Web `npm test` | **220/220** |
| OpenAPI | `TS_NODE_TRANSPILE_ONLY=1 npm run openapi:export` → `contracts/api/openapi.json` updated (new `GET /notifications/provider-capabilities`) |
| Lint | ESLint clean on every changed line; new files formatted; unit spec uses `any` for mocks like the other notification suites |

Not run: live SMTP, WhatsApp, IntellixAPI or push calls (no credentials; stand-ins only); signed-in browser walkthrough of the two web changes; mobile build checks (no mobile code changed).

## 8. Blocked capabilities and exact dependencies

| Capability | Dependency |
| --- | --- |
| IntellixAPI template discovery, sender-number listing, delivery status webhooks/retrieval | IntellixAPI API documentation for those operations (only template send is documented, `docs/security/OTP_INTEGRATION.md`) |
| Consuming Automation Studio Part 5 domain events, capability matrix and handoff | Automation Studio Part 5 (not built; AUTO-BLK-002) |
| Wallet charging for platform-funded WhatsApp/email | An approved notification price policy (owner) |
| Mobile push to real devices | Native projects + approved Firebase packages (MOB3-001) |
| SMTP OAuth (Gmail / Microsoft 365) presets | Not built; needs an approved OAuth client design |

## 9. Remaining Part 5A work (not done in this increment)
1. USER-scope personal WhatsApp/SMTP integrations with entitlement and "may only notify yourself" checks, plus web wizards.
2. Provider presets/guidance for Gmail, Google Workspace, Zoho, Hostinger, Microsoft 365, Amazon SES (each to be checked against the provider's current documentation).
3. Workspace announcements analytics, routing-policy builder for fallback chains with cycle detection, escalation stop conditions beyond the relevance rules.
4. Provider-level circuit breaker and per-provider concurrency limits (rate limit + quota exist).
5. Automation Studio conditions (channel available, recipient has a verified destination, consent, quiet hours, integration healthy, entitlement, budget) and actions (schedule reminder, cancel pending notification, escalate) as Studio capabilities.
6. `milestone.overdue` should carry `resourceType: 'MILESTONE'` so the relevance check covers it.
7. Mobile: show `UNKNOWN_OUTCOME` where delivery history is shown (none today on mobile).

## 10. Acceptance criteria status

| Criterion | Status |
| --- | --- |
| Existing modules use a centralized pipeline | Met (pre-existing) |
| Users manage personal WhatsApp/SMTP | **Not met** (§9.1) |
| Workspace admins manage workspace providers | Met (pre-existing) |
| Super admins manage platform policies, entitlements, availability | Met (pre-existing) |
| Credentials encrypted and redacted | Met (pre-existing); descriptors expose field names only |
| Routing respects hierarchy, permissions, preferences | Met (pre-existing); consent and relevance now rechecked at send time |
| Web and mobile use shared contracts | Met for existing endpoints; new endpoints in OpenAPI |
| Statuses reflect provider capabilities | Improved: unknown outcomes no longer retried; descriptors state what each provider reports |
| No duplicate messages or charges from duplicates/retries | Improved: ambiguous timeouts and Studio re-sends no longer duplicate |
| Delayed delivery revalidates eligibility | Met for access, membership, workspace status, consent, mute and the listed reminder events |
| Automation Studio exposes only operational notification capabilities | Partly: Send notification is operational and idempotent; WhatsApp stays refused; conditions not built |
| Mandatory tests pass | Partial: the scenarios in §7 pass; many §25 scenarios depend on unbuilt items |
| Nothing unrelated broken | Related suites pass; full backend suite not run in this increment |
