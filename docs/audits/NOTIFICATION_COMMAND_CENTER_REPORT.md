# Notification Command Center — Delivery Report (DEC-353)

- **Date**: 2026-12-11
- **Branch**: `feat/mobile-app` (uncommitted, mixed with other sessions' uncommitted work; not deployed)
- **Baseline audit**: [NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md](./NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md)

## 1. Summary

The notification, wallet and WhatsApp code had one money leak and three safety gaps that are now closed:

1. An official (paid) message could go out after a workspace's own WhatsApp/SMTP failed, and was then delivered free when the after-the-fact wallet charge was refused. Now every official send is authorized against the wallet **before** it is dispatched; nothing official goes out without that authorization.
2. Webhook verification could crash with HTTP 500 on a token or signature of the wrong length. Both the platform and workspace webhooks now fail cleanly.
3. Wallet debits made by the central wallet never raised low-balance alerts, and customers could not set the alert. The check now runs inside every wallet debit, writes one outbox event per crossing, and workspace billing admins set the threshold themselves.
4. Switching the platform's official sender off also stopped workspaces' own accounts. Only the emergency stop does that now.

On top of that: explicit, persisted sender modes; quota warnings and admin alerts that actually fire; failover that renders the target channel's template; registry-driven WhatsApp template mapping validated at save time; a web **Notification Command Center** at `/alerts-wallet`; and a mobile **Alerts & wallet** screen under More → Workspace administration.

## 2. Before and after

```text
BEFORE                                                   AFTER
executeSingleDelivery                                    executeSingleDelivery
  kill switch: platform channel off => drop ALL            resolveRoute()  -> RoutePlan {mode, primary, fallbackPermitted}
  prepareChannelBilling                                    emergency stop  -> drop ALL (authoritative)
    own connection (CONNECTED|ERROR) => $0, no hold        official off    -> own channel still sends, no fallback
  provider: own fails -> official fallback (sent)          quota (own route: workspace limits only), 80 % / 100 % admin alerts
  settle: reserve AFTER send; refused => recordUsage(0)    prepareChannelBilling(plan)
                                                             OFFICIAL  : authorize (free | included | hold) or suppress (+ in-app)
                                                             WORKSPACE : no charge; if fallback allowed, authorize the
                                                                         fallback FIRST; refusal => own channel only
                                                           provider(allowPlatform = authorization exists)
                                                           settle exactly once: commit used authorization, release /
                                                             restore unused one; timeout keeps only an official hold
```

## 3. The 13 audit findings, re-checked against the code

| ID | Status found | What was done | Evidence |
|---|---|---|---|
| P0-1 free official fallback | **Confirmed** (`notification-delivery.service.ts` post-send reserve; `recordUsage(0)` on refusal) | Route decided first; official authorization before dispatch; refused authorization never blocks the own send; strict own mode never falls back; unused authorization released / allowance restored; settle once | unit tests 1–12, 11b, 12b, 17, 17b |
| P0-2 webhook RangeError | **Confirmed**, plus two more crash paths (below) | `secretsMatch` hashes both sides before `timingSafeEqual`; `hmacSha256Matches` validates hex first | unit tests 18, 18b, 19, 20, signatures |
| P0-3 central wallet alerts | **Confirmed** | `WalletsService.checkLowBalance` inside every debit/credit transaction; conditional `alerted_at` claim; outbox `billing.alert` in the same transaction; consumer `WalletAlertService` notifies chosen people; `GET/PUT /billing/wallet/alert` | PostgreSQL e2e 21, 22, 22b, 23 |
| P0-4 kill switch blocks own channels | **Confirmed** (delivery and policy evaluation) | `isForcedDisabled` stays authoritative; `isEnabled=false` only removes the official sender/fallback; own route uses workspace limits and a separate rate bucket | unit tests 7, 7b, 8 |
| P1-1 no sender choice | **Confirmed** | `whatsapp_sender_mode` / `email_sender_mode`; `GET/PUT /notifications/sender-modes`; refuses unavailable modes; paid modes need `billing.manage` and `acknowledgeCharges` | unit tests (sender mode changes) |
| P1-2 four admin pages | **Confirmed** | `/alerts-wallet` with 8 views; legacy routes unchanged and linked | web typecheck/build |
| P1-3 hardcoded WhatsApp events | **Confirmed** | `mappableEvents()` from `NotificationRegistryService` (WhatsApp-capable, no SECURITY/OTP) + legacy keys; save validates approval, language, parameter count; nothing saved if any row is invalid | unit tests 27, 27b, 28 |
| P1-4 quota warnings dead | **Confirmed** | `warningTriggeredPct` and new `exhaustionAlertDue` (first refusal per period via `alerted_100_at`) dispatch `usage.limit_approaching` / `usage.quota_exceeded` to owner + admins; loop guard `quotaAlert`; reserved quota released when nothing goes out | unit tests 24, 25/26, loop guard, release |
| P1-5 failover reuses payload | **Confirmed** | `renderForFallback` re-renders the target channel; source-channel fields stripped; private values redacted; no WhatsApp template => no failover; no chained failover | unit tests 29 (4 cases) |
| P1-6 mobile admin | **Confirmed** | Built (not in this commit: ships with the uncommitted More hub, DEC-336) — More → Workspace administration → Alerts & wallet: actions, wallet, pause/resume, low-balance threshold, sender modes, channel health, recent failures | mobile tests (9) |
| P2-1 analytics split | **Confirmed** | `GET /notifications/analytics`: trend, sender split, cost by channel (billing rights only), errors, median latency, fallback count, reconciliation against settled holds | web Analytics view |
| P2-2 hidden pricing | **Confirmed** | Rates and allowances in the overview, sender cards and confirmation dialogs | web Wallet/Channels views |
| P2-3 raw Meta setup | **Partially resolved** | Setup progress (7 steps from observed state), webhook status (6 states, quiet ≠ broken), dynamic mapping, rate-limited test message (`POST /integrations/whatsapp/:id/test-message`). Embedded signup with Meta is not added (needs a Meta app review; not invented) | web Channels/Templates views |

## 4. Additional defects found and fixed

| ID | Defect | Fix |
|---|---|---|
| NCC-X1 | Workspace WhatsApp webhook: a 64-char **non-hex** signature passed the length check, decoded to a shorter buffer and crashed `timingSafeEqual` (HTTP 500) | `hmacSha256Matches` checks `^[0-9a-f]{64}$` first |
| NCC-X2 | Workspace verify token compared JS string length, not UTF-8 byte length (`'é'×4` vs `'abcd'` crashed) | `secretsMatch` |
| NCC-X3 | Platform webhook HMAC compared UTF-8 strings of possibly different byte length | `hmacSha256Matches` |
| NCC-X4 | `retryDelivery` re-queued **any** status, including ACCEPTED / DELIVERED / UNKNOWN_OUTCOME (duplicate send and charge), and reset `retryCount` so the next hold reference collided with a settled hold | Only FAILED/EXPIRED or non-consent SUPPRESSED; UNKNOWN_OUTCOME must be resolved; conditional claim; `retryCount` kept, `holdReference` cleared |
| NCC-X5 | Delivery list returned `payloadJson` (message bodies, template values) to the browser | Removed from list items; the new detail endpoint returns only safe fields |
| NCC-X6 | Included allowance consumed by a failed or retried official attempt was never given back | `CentralWalletService.restoreIncluded` (idempotent `incl-rel:` record) used on failure/retry and for unused fallback reservations |
| NCC-X7 | Router errors fell back to the official sender (unbilled) | Routing failure is now retryable and sends nothing |
| NCC-X8 | Settlement read `hold.settledMinor` (not a column), so charged amounts fell back to the quote | Reads `committedMinor` |

## 5. Database migration `20270119000000_notification_command_center`

Additive only (rollback in `prisma/rollbacks/`):

- `notification_workspace_settings.whatsapp_sender_mode`, `email_sender_mode` (TEXT, NULL)
- `notification_deliveries.sender_mode`, `actual_sender`, `fallback_reason` (TEXT, NULL) + index `(workspace_id, actual_sender, created_at)`
- new table `wallet_alert_configs` (one row per workspace, `threshold_minor >= 0` check)

**Existing data and routing**: no backfill. A NULL sender mode is resolved at send time exactly as before (own account first when connected; official fallback unless the connection turned it off). The only behaviour change for existing workspaces is the fix itself: a fallback official message now needs a wallet authorization first. Applied cleanly with `prisma migrate deploy` on the PostgreSQL test database `task_management_walletholds_test`.

## 6. API contract changes (all additive; `contracts/api/openapi.json` regenerated)

| Method | Path | Rights |
|---|---|---|
| GET | `/workspaces/:id/notifications/alerts-wallet-overview` | any of notifications / logs / billing / integrations; sections filtered per right |
| GET, PUT | `/workspaces/:id/notifications/sender-modes` | read: any; write: `notifications.manage` (+ `billing.manage` and `acknowledgeCharges` for a paid mode) |
| GET | `/workspaces/:id/notifications/analytics?days=` | `notifications.logs.view`; costs only with billing view |
| GET | `/workspaces/:id/notifications/deliveries/:deliveryId` | `notifications.logs.view`; billing block only with billing view |
| POST | `/workspaces/:id/notifications/deliveries/:deliveryId/resolve` | `notifications.retry` |
| GET, PUT | `/workspaces/:id/billing/wallet/alert` | `billing.view` / `billing.manage` |
| POST | `/workspaces/:id/integrations/whatsapp/:connId/test-message` | `integrations.manage`; 5/min throttle + 5 per 10 min per connection |
| GET | `/workspaces/:id/notifications/deliveries` | new filters `actualSender`, `billingMode`, `errorCode`, `eventPrefix`, `correlationId`; `payloadJson` no longer returned |

New notification event `billing.wallet_low_balance` (mandatory, billing). New navigation item `alerts-wallet`. No new permission keys.

## 7. Verification (commands actually run)

See `.ai/PROGRESS.md` (DEC-353) for the exact commands and counts. Not run: a signed-in browser walkthrough of `/alerts-wallet` and the mobile screen on a device; a live WhatsApp/Meta message (chargeable; not authorized); production deploy.

## 8. Remaining limitations

- `NCC-L1` Embedded WhatsApp signup (Meta "Embedded Signup") is not implemented; setup still needs WABA ID, phone number ID, token and app secret.
- `NCC-L2` Quota counters are per channel for the workspace; official vs own traffic is separated in delivery records and analytics, not in quota counters.
- `NCC-L3` The policy decision for each delivery is not stored; the drawer shows route, attempts and settlement, and policy preview stays in Notification Policies → preview.
- `NCC-L4` Wallet alert "selected people" can be set through the API; the web form offers owner / owner + admins.
- `NCC-L5` Web Policies/Automation/Templates views reuse the existing settings editor (scoped tabs); its visual style predates the command center.

## 9. Deployment readiness

Ready for review, **not** for production yet: commit (only DEC-353 files), push, deploy backend with `infrastructure/deploy/deploy-backend.sh` (backs up the DB, runs `prisma migrate deploy`). After deploy, check one official send and one own-account send per channel in a test workspace.
