# Complete Notification Systems, Alerts & Wallet, and Customer WhatsApp API Audit & Master Upgradation Prompt

- **Date**: 2026-12-11
- **Status**: Audited across `backend/`, `web-frontend/`, and `mobile-frontend/` (zero application files or database records mutated)
- **Scope**: End-to-End Notification Engine & Preferences + Central Wallet, Spend Controls & Low-Balance Alerts + Platform Official (`WHATSAPP_INTELLIX`) vs Customer BYO WhatsApp Cloud API (`WHATSAPP_CLOUD`) Routing & Admin Experience Consolidation

---

## Executive Summary

The codebase already contains strong foundational primitives across three separate modules:
1. A multi-channel **Notification Engine** ([notification-engine.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-engine.service.ts), [notification-delivery.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts), [notification-policy.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-policy.service.ts)) with rules, escalations, quiet hours, digests, mutes, consents, webhooks, and Web/Mobile push.
2. An **Integrations Hub** ([channel-router.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/channel-router.service.ts), [whatsapp-cloud.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts)) supporting workspace Meta WhatsApp Cloud API (`WHATSAPP_CLOUD`) and custom `SMTP`.
3. A **Central Wallet & Spend Controls** subsystem ([central-wallet.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/central-wallet.service.ts), [wallets.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/wallets.service.ts), [metering.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/metering.service.ts), [portal.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/customer/portal.service.ts)) with holds, monthly budget caps, and pause switches.

However, cross-stack inspection uncovered **13 verified bugs & architectural gaps (`4 P0`, `6 P1`, `3 P2`)**—most notably:
- A **free-message billing bypass** when a broken/`ERROR` workspace WhatsApp or SMTP connection falls back to the Official Intellix.Bot channel (`P0-1`).
- Unhandled **HTTP 500 crashes** on malformed webhook verify tokens (`P0-2`).
- **Central Wallet spends never fire `alertMinor` low-balance alerts**, and customers cannot configure alert thresholds themselves (`P0-3`).
- Platform notification kill-switches can block customers' own BYO WhatsApp accounts (`P0-4`).
- **No explicit customer toggle** to choose between **Intellix.Bot Official Channel** vs **Workspace's Own WhatsApp API Channel** (`P1-1`), and **4 disconnected Admin UIs** where Notification Settings, BYO WhatsApp Cloud API, Wallet/Spend Controls, and Alert Thresholds should instead live in one unified Admin **Alerts, Wallet & Notifications** experience (`P1-2`).

---

## Part I — How the Systems Work Today

### 1. Current End-to-End Architecture & Control Flow

```text
Domain Outbox Events + 60s Deadline Sweep (task.*, approval.*, hr.*, attendance.*, billing.alert)
  │
  ▼
NotificationEngineService.dispatch()
  ├── Evaluates 4-level hierarchy:
  │     Platform Kill-Switch / Config -> Workspace Settings & Event Matrix -> Scoped Rules -> User Prefs, Consents & Quiet Hours
  └── Enqueues NotificationDelivery rows (worker tick every 5s + immediate IN_APP/setImmediate dispatch)
        │
        ▼
NotificationDeliveryService.executeSingleDelivery()
  ├── Re-checks AuthZ + Mutes + DispatchGuard (opt-out / closed task/approval relevance)
  ├── Checks Rate Limit (Redis/memory) & Quota (NotificationUsage DAILY/MONTHLY)
  ├── prepareChannelBilling()
  │     ├── Calls channelRouterRegistry.router.hasActiveWorkspaceConnection(workspaceId, channel)
  │     │     └── If TRUE (status in ['CONNECTED','ERROR']): skips CentralWallet hold ($0)!
  │     └── Otherwise: CentralWallet quote/consumeIncluded OR reserve hold under scope 'NOTIFICATION'
  │
  ▼
Transport Dispatch
  ├── WHATSAPP: NotificationProviderService.sendWhatsAppTemplateViaProvider()
  │     ├── 1. Calls ChannelRouterService.sendWhatsApp() -> WhatsAppCloudService (Meta Graph API)
  │     └── 2. If unconfigured OR fails with allowFallback=true -> sendWhatsAppViaPlatform() (WHATSAPP_INTELLIX)
  └── settleChannelBilling() -> commit/release hold (or unguarded fallback post-send!)
```

### 2. Where Customer Admin Controls Currently Live (Fragmented Across 4 Surfaces)

| Capability | Current Web UI Location | Current Backend Controller / Service |
|---|---|---|
| **Notification Events, Rules, Escalations, Quiet Hours, Templates, Delivery History** | `/settings/notifications` ([WorkspaceNotificationSettings.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx)) | [workspace-notifications.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/controllers/workspace-notifications.controller.ts) (`NotificationPolicyService`) |
| **Customer Own WhatsApp Business API (`WHATSAPP_CLOUD`) & Custom `SMTP`** | `/integrations?open=WHATSAPP_CLOUD` & `/integrations/settings` ([MessagingPanels.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/integrations/MessagingPanels.tsx)) | [workspace-integrations.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/controllers/workspace-integrations.controller.ts) (`WhatsAppCloudService`, `ChannelRouterService`) |
| **Wallet Balances, Top-up, Ledger, Notification Budget Cap / Pause** | `/billing?tab=wallet` ([billing/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/billing/page.tsx#L329-L465)) | [customer.controllers.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/customer/customer.controllers.ts#L80-L97) (`PortalService`, `CentralWalletService`) |
| **Wallet Low-Balance Alert Threshold (`alertMinor`)** | Super Admin only ([commerce.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/admin/pages/commerce.tsx#L344)) | [commerce.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/platform/commerce.service.ts#L453) (missing from customer `/billing`) |
| **Personal Preferences, Opt-Out Consents & Push Devices** | `/account?tab=notifications` ([NotificationPreferencesTab.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/account/NotificationPreferencesTab.tsx)) & Mobile ([NotificationSettingsScreen.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/screens/NotificationSettingsScreen.tsx)) | [notifications.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/controllers/notifications.controller.ts) (`NotificationsService`, `NotificationPolicyService`) |

---

## Part II — Verified Bug Audit Register

### P0 — Critical Billing, Security & Reliability Bugs

| ID | Bug | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P0-1** | **Free Official Intellix.Bot WhatsApp/Email bypass via broken BYO channel + platform fallback** | [notification-delivery.service.ts#L117-L132](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L117-L132), [notification-delivery.service.ts#L327-L366](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L327-L366), [channel-router.service.ts#L47-L51](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/channel-router.service.ts#L47-L51), [notification-provider.service.ts#L1133](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-provider.service.ts#L1133) | `ChannelRouterService.activeConnection` includes `status: { in: ['CONNECTED', 'ERROR'] }`, so `prepareChannelBilling` skips pre-send balance checks and holds (`billingMode: 'WORKSPACE_OWNED', amountMinor: 0`). When the broken/unmapped workspace connection fails and falls back to `sendWhatsAppViaPlatform`, the official message is **already delivered** before `settleChannelBilling` attempts `centralWallet.reserve` (`332`). When `reserve()` fails (`INSUFFICIENT_FUNDS`, `SPEND_PAUSED`, or `BUDGET_EXCEEDED`), line `357` calls `recordUsage(..., 0)` — allowing `$0`-wallet workspaces to consume paid Intellix.Bot WhatsApp/Email traffic for free. |
| **P0-2** | **WhatsApp webhook verification crashes (HTTP 500 `RangeError`) on mismatched token lengths** | [notification-webhook.service.ts#L30-L51](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-webhook.service.ts#L30-L51), [whatsapp-cloud.service.ts#L450](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts#L450) | `NotificationWebhookService.verifyWhatsAppChallenge` passes `Buffer.from(String(params.token))` and `Buffer.from(String(rt.webhookVerifyToken))` directly into `crypto.timingSafeEqual` without checking byte lengths first. Any caller submitting a verify token with a different byte length triggers Node's `RangeError: Input buffers must have the same byte length`. |
| **P0-3** | **Central Wallet spends never trigger low-balance alerts & customers cannot set `alertMinor`** | [central-wallet.service.ts#L429-L540](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/central-wallet.service.ts#L429-L540), [wallets.service.ts#L132](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/wallets.service.ts#L132), [metering.service.ts#L62](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/metering.service.ts#L62), [metering.service.ts#L95-L110](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/metering.service.ts#L95-L110), [commerce.service.ts#L453](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/platform/commerce.service.ts#L453) | Low-balance alerting (`lowBalance()` reading `wallet.alertMinor`) is only wired into legacy `MeteringService`. `CentralWalletService.reserve/commit` (which deducts all notification and AI/automation holds) never checks `wallet.alertMinor` or emits a `billing.alert` low-balance event. Furthermore, only Super Admin can set `alertMinor` ([commerce.tsx#L344](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/admin/pages/commerce.tsx#L344))—workspace admins have zero self-serve control. |
| **P0-4** | **Platform notification channel kill-switch blocks workspace-owned BYO channels & splits policy authority** | [notification-delivery.service.ts#L691-L698](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L691-L698), [notification-policy.service.ts#L1335-L1343](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-policy.service.ts#L1335-L1343), [hub-core.service.ts#L111-L130](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/core/hub-core.service.ts#L111-L130) | Disabling `WHATSAPP` (or `EMAIL`) on `NotificationChannelConfig(PLATFORM)` suppresses **all** deliveries—including tenants using their own Meta `WHATSAPP_CLOUD` or `SMTP` credentials—even when `IntegrationProviderPolicy` says `allowWorkspaceConnections: true` / `requireOwnCredentials: true`. Meanwhile workspace rate/daily/monthly limits in `NotificationUsageService` throttle customer-owned Meta sends using platform counters. |

### P1 — Missing Core Features, Admin Fragmentation & Broken Workflows

| ID | Bug / Gap | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P1-1** | **No customer choice between Intellix.Bot Official Channel vs Own WhatsApp API Channel** | [channel-router.service.ts#L63-L83](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/channel-router.service.ts#L63-L83), [channel-router.service.ts#L109-L121](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/channel-router.service.ts#L109-L121), [WorkspaceNotificationSettings.tsx#L564-L595](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx#L564-L595) | Once `WHATSAPP_CLOUD` is saved and enabled, `ChannelRouterService` unconditionally forces BYO first; there is no workspace sender-mode preference (`INTELLIX_OFFICIAL` vs `WORKSPACE_OWN` vs `WORKSPACE_OWN_WITH_FALLBACK`) allowing a customer to switch between Official and Own channels without pausing/disconnecting credentials, nor any per-event or category override. |
| **P1-2** | **Admin experience is fragmented across 4 pages with no dedicated "Alerts & Wallet" hub** | [WorkspaceNotificationSettings.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx), [integrations/settings/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/integrations/settings/page.tsx), [billing/page.tsx#L329-L465](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/billing/page.tsx#L329-L465), [MessagingPanels.tsx#L289-L454](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/integrations/MessagingPanels.tsx#L289-L454) | Notification Policies (`/settings/notifications`), Customer WhatsApp API setup & template mapping (`/integrations`), Wallet top-up + `NOTIFICATION` spend caps (`/billing?tab=wallet`), and Alert Thresholds are scattered across separate routes and permission gates (`notifications.manage`, `integrations.manage`, `billing.view`), forcing workspace admins to bounce across pages to configure outbound alerts. |
| **P1-3** | **Customer WhatsApp mapping restricted to 11 hardcoded events & lacks parameter validation** | [catalog.ts#L125-L137](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/catalog.ts#L125-L137), [whatsapp-cloud.service.ts#L301-L327](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts#L301-L327), [whatsapp-cloud.service.ts#L363-L364](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts#L363-L364) | `WHATSAPP_MAPPABLE_EVENTS` hardcodes only 11 events (`task.*`, `approval.*`, `workspace.invitation`, `project.status.changed`, `report.ready_for_download`). `saveMapping` rejects all other workspace events (Attendance, Leave, HRMS, Escalations, Alerts) with `UNKNOWN_EVENT`, and does not validate placeholder `bodyParamCount` at save time—deferring failures until live dispatch (`TEMPLATE_PARAMETER_MISMATCH`). |
| **P1-4** | **80% quota warning & `NOTIFY_ADMIN` quota exhaustion action are unimplemented dead code** | [notification-usage.service.ts#L15](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-usage.service.ts#L15), [notification-usage.service.ts#L295-L313](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-usage.service.ts#L295-L313), [notification-delivery.service.ts#L728-L741](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L728-L741) | `checkAndReserveQuota` computes `warningTriggeredPct` and sets `alerted80At`, and DTOs accept `quotaExhaustedAction: 'NOTIFY_ADMIN'`, yet `NotificationDeliveryService` never inspects `warningTriggeredPct` and handles `'NOTIFY_ADMIN'` identically to `'BLOCK'`. Workspace admins receive zero quota warning or exhaustion alerts. |
| **P1-5** | **Cross-channel `PRIMARY_WITH_FAILOVER` reuses incompatible channel payload** | [notification-engine.service.ts#L1151-L1156](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-engine.service.ts#L1151-L1156), [notification-engine.service.ts#L1292-L1297](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-engine.service.ts#L1292-L1297), [notification-delivery.service.ts#L1215-L1251](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L1215-L1251) | `triggerFallback` enqueues a failover `NotificationDelivery` by cloning `payload` from the failed primary channel without re-rendering `NotificationTemplateService` for `fallbackChannel`. Failing over `EMAIL -> WHATSAPP` misses WhatsApp template/parameters; failing over `WHATSAPP -> EMAIL` misses formatted Email HTML/subject. |
| **P1-6** | **Mobile lacks admin Alerts, Wallet controls, WhatsApp sender selection & workspace notification policies** | [BillingScreen.tsx#L130-L136](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/billing/BillingScreen.tsx#L130-L136), [moreHub.ts#L148-L155](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/workspaces/moreHub.ts#L148-L155), [NotificationSettingsScreen.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/screens/NotificationSettingsScreen.tsx) | Mobile shows read-only wallet balances with a static message redirecting to web and offers personal notification settings only; workspace admins on mobile have no Alerts & Wallet summary, low-balance banner, or Official vs BYO WhatsApp status indicator. |

### P2 — Transparency, Analytics & Provider Gaps

| ID | Bug / Gap | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P2-1** | **Usage & Cost analytics split across 3 tables; Notification Usage tab omits cost/sender metrics** | [WorkspaceNotificationSettings.tsx#L1090-L1113](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/settings/WorkspaceNotificationSettings.tsx#L1090-L1113), [channel-router.service.ts#L126-L143](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/channel-router.service.ts#L126-L143) | `WorkspaceNotificationSettings` `Usage` tab shows only 4 aggregate counts (`totalGenerated`, `totalSent`, `confirmedDelivered`, `failed`). Admins cannot see Intellix.Bot Official vs Own WABA volume, wallet debits per channel, fallback counts, or active `UsageRate` unit pricing. |
| **P2-2** | **Intellix.Bot Official per-message pricing & wallet estimate hidden before enabling paid channels** | [portal.service.ts#L156-L180](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/customer/portal.service.ts#L156-L180), [notification-delivery.service.ts#L173-L187](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notification-delivery.service.ts#L173-L187) | Workspaces cannot preview `whatsapp_messages` / `platform_email_messages` / `platform_push_messages` unit rates, included plan allowances, or remaining wallet runway directly inside Notification/Channel settings. |
| **P2-3** | **Customer BYO WhatsApp only supports raw Meta Cloud API credentials** | [catalog.ts#L43-L59](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/catalog.ts#L43-L59), [whatsapp-cloud.service.ts#L110-L160](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations-hub/messaging/whatsapp-cloud.service.ts#L110-L160) | Requires manual WABA ID, Phone Number ID, System User Permanent Access Token, App Secret, and manual Meta webhook callback configuration, with no test-message send wizard or webhook-heartbeat indicator inside Notification Settings. |

---

## Part III — Architectural & UX Solutions (Unified "Alerts & Wallet + Notification Settings" Design)

### 1. Unified Workspace Admin Information Architecture (`/alerts-wallet` & `/settings/notifications`)

Consolidate all outbound alerting, channel routing, wallet funding, and notification policies into one cohesive **Admin Alerts & Wallet Hub** (while aliasing `/settings/notifications` cleanly to the Notifications sub-view and keeping `/account?tab=notifications` strictly for personal member preferences):

1. **Overview & Alerts Health Banner**:
   - Live Wallet balance (`CASH` + `PREPAID` + `PROMO`), included plan message allowances remaining, estimated days/messages remaining at current 7-day burn rate, active WhatsApp/Email sender badge (**Intellix.Bot Official** vs **Your WhatsApp Business API**), and actionable warning banners when balance <= `alertMinor`, monthly cap >= 80%, or BYO webhook/token is unhealthy.
2. **Sender Channel Selector (`Intellix.Bot Official` vs `Customer Own WhatsApp API`)**:
   - Explicit 3-mode selector persisted on workspace settings/channel config (respecting platform `requireOwnCredentials` and `fallbackPolicy`):
     - **`INTELLIX_OFFICIAL`** — Send via Intellix.Bot's pre-approved official WhatsApp number (instant setup, uses plan included allowance + Wallet pay-as-you-go at transparent displayed unit rate).
     - **`WORKSPACE_OWN`** — Send exclusively via customer's connected WhatsApp Business Cloud API (`$0` Intellix.Bot per-message wallet charge; fails transparently with actionable admin alert if credentials/template expire—never silently bills the wallet).
     - **`WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK`** — Primary on customer's WhatsApp API; falls back to Intellix.Bot Official **only if pre-flight wallet/spend-control check succeeds** (strictly eliminating `P0-1` free bypass).
   - Embedded inline **Customer WhatsApp API Manager** right inside this tab (no hopping to `/integrations`): connect Meta Cloud API credentials, test connection, send a live test WhatsApp template to admin's phone, copy callback URL + verify token, inspect last webhook delivery timestamp, sync templates from Meta, and map templates across **all** workspace events dynamically (derived from `NotificationRegistryService`, fixing `P1-3`).
   - Parallel clean selector for **Email** (`Intellix.Bot Official` vs `Workspace Custom SMTP` vs `Own SMTP with Official Fallback`).
3. **Wallet, Alerts & Spend Controls**:
   - Balances + Instant Top-up / Auto-alert configuration:
     - **Low-Balance Alert Threshold (`alertMinor`)** editable directly by workspace billing/notification admins + selectable Alert Recipients (Workspace Owner / Admins / Billing Email) + Channels (`IN_APP`, `EMAIL`, `WHATSAPP`).
     - **Notification Monthly Spend Cap & Pause Switch** (`WalletSpendControl` `NOTIFICATION` scope) + live Unit Price Card (`whatsapp_messages`, `platform_email_messages`, `platform_push_messages`).
     - **Quota Warning (80%) & Exhaustion Behavior (`BLOCK` / `FALLBACK_IN_APP` / `NOTIFY_ADMIN`)** actually wired into `NotificationDeliveryService` to alert admins (`P1-4`).
     - **Unified Spend & Delivery Ledger**: Combines `WalletTransaction` debits, `NotificationDelivery` official vs BYO status/costs, and `IntegrationMessageLog` events in one filterable table.
4. **All Workspace Notification Settings Unified**:
   - **Notification Events Matrix**, **Scoped Alert Rules & Audience Builder**, **Task/Approval/Deadline Reminders**, **Multi-Level Escalations**, **Workspace Quiet Hours & Digests**, and **Channel Templates** (`EMAIL`, `IN_APP`, `WHATSAPP` mapping) inside the same unified workspace admin center.

---

## Part IV — Master Solutions & Upgradation Prompt

Copy and execute the prompt below when ready to implement the complete upgrade across `backend/`, `web-frontend/`, and `mobile-frontend/`.

```markdown
You are upgrading the Complete Notification System, Alerts & Wallet Hub, and Customer WhatsApp API Channel Architecture across `backend/`, `web-frontend/`, and `mobile-frontend/`.

## Mandatory Pre-Execution Protocol
1. Read `AGENTS.md`, `PROJECT.md`, `.ai/MEMORY.md`, `.ai/CONTEXT.md`, `.ai/RULES.md`, `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/HANDOFF.md`, and `docs/audits/NOTIFICATION_ALERTS_WALLET_WHATSAPP_AUDIT_AND_UPGRADATION_PROMPT.md`.
2. Preserve server-authoritative RBAC, strict tenant isolation (`workspaceId`), RFC 7807 `ProblemDetails` responses, AES-256-GCM secret sealing (`SecretBoxService` / `HubCoreService`), and non-destructive zero-data-loss Postgres migration rules (additive columns/tables only; never reset or truncate live DBs).
3. Do NOT hardcode or pick unapproved third-party OTP SMS vendors (`STATUS: BLOCKED` on SMS OTP vendor selection). Platform WhatsApp (`WHATSAPP_INTELLIX`) and Workspace Meta Cloud (`WHATSAPP_CLOUD`) must both work through clean existing abstractions.

---

## Implementation Phases

### Phase 1 — Backend Billing Integrity, Webhook Safety & Wallet Alerts (`backend/`)
1. **Eliminate Free Official Channel Fallback Bypass (`P0-1`, `notification-delivery.service.ts`, `channel-router.service.ts`, `notification-provider.service.ts`)**:
   - In `ChannelRouterService.activeConnection` / `decide`:
     - Read workspace channel routing mode (`whatsappChannelMode`: `'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'`, and `emailChannelMode`: `'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'`).
     - Never route through a disconnected/`NEEDS_REAUTH` connection or treat `status === 'ERROR'` as free `WORKSPACE_OWNED` when platform fallback may incur charges.
   - In `NotificationDeliveryService.prepareChannelBilling`:
     - Distinguish strict `WORKSPACE_OWN` (no hold needed, fallback disallowed) from `INTELLIX_OFFICIAL` AND `WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK`: when fallback to the paid Intellix.Bot Official channel is permitted (`WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK` or `ALWAYS_FALLBACK`), **reserve the Central Wallet hold (or consume included allowance) BEFORE invoking `sendWhatsAppTemplateViaProvider` / email send**, and pass `allowPlatform: true` ONLY when that hold/allowance check succeeded! Release the hold in `settleChannelBilling` if the workspace's own channel succeeded (`usedWorkspaceChannel === true`). Never deliver a chargeable platform fallback message for free after a failed post-send `reserve()`.
2. **Fix Webhook Timing-Safe Verification Crash (`P0-2`, `notification-webhook.service.ts`)**:
   - Guard length equality before `crypto.timingSafeEqual` inside `verifyWhatsAppChallenge` (matching `whatsapp-cloud.service.ts`), returning clean `401 WEBHOOK_VERIFICATION_FAILED` instead of `RangeError`.
3. **Wire Low-Balance Alerts & Customer-Configurable Thresholds (`P0-3`, `central-wallet.service.ts`, `portal.service.ts`, `customer.controllers.ts`, `metering.service.ts`)**:
   - Trigger unified idempotent `lowBalance` checks (using `wallet.alertMinor` + `alertedAt`, resetting `alertedAt` on recharge/credit above threshold) from `CentralWalletService.commit` (and wallet debit helpers) via outbox `billing.alert` + in-app/email/WhatsApp notification to workspace owners & admins.
   - Add customer endpoints under `BillingController` (`PUT /workspaces/:workspaceId/billing/wallet/alert` protected by `BILLING_MANAGE`) allowing workspace admins to set/clear their own `alertMinor` threshold, alert recipients, and preferred alert channels.
4. **Decouple Platform Kill-Switch vs BYO Channels (`P0-4`, `notification-delivery.service.ts`, `notification-policy.service.ts`)**:
   - In `evaluateDeliveryPolicy` and `executeSingleDelivery`, distinguish `PLATFORM_CHANNEL_DISABLED` for Intellix.Bot Official senders vs `isForcedDisabled` emergency kill switch: when a workspace uses `WORKSPACE_OWN` and `IntegrationProviderPolicy.allowWorkspaceConnections === true`, allow BYO `WHATSAPP_CLOUD`/`SMTP` even if the platform IntellixAPI credential is off/disabled (unless emergency `isForcedDisabled` is active). Track BYO vs Official counters separately so platform limits do not choke BYO sends.
5. **Fix Quota Alerts (`P1-4`) & Cross-Channel Failover Rendering (`P1-5`)**:
   - Inside `NotificationDeliveryService.executeSingleDelivery`, dispatch throttled admin notifications when `quota.warningTriggeredPct` triggers (80%) OR when `exhaustedAction === 'NOTIFY_ADMIN'` hits 100%.
   - Inside `NotificationDeliveryService.triggerFallback`, re-render target channel subject/body/HTML/template parameters via `NotificationTemplateService.renderForDelivery` (and resolve WhatsApp template mapping for `fallbackChannel === 'WHATSAPP'`) rather than cloning the failed channel's payload.

---

### Phase 2 — Customer Channel Choice & Unified Admin Notifications/Wallet APIs (`backend/`)
1. **Explicit Customer Channel Selector (`P1-1`, `NotificationWorkspaceSetting` / Prisma additive migration + DTOs)**:
   - Persist `whatsappChannelMode` (`INTELLIX_OFFICIAL` | `WORKSPACE_OWN` | `WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK`) and `emailChannelMode` on `NotificationWorkspaceSetting` (additive Prisma migration preserving all existing rows; default existing active BYO workspaces to `WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK` or `WORKSPACE_OWN` per `fallbackToPlatform`, and others to `INTELLIX_OFFICIAL`).
   - Reject setting `INTELLIX_OFFICIAL` if platform `IntegrationProviderPolicy.requireOwnCredentials` is enabled with a clear actionable error code.
2. **Expand Customer WhatsApp Event Mapping Catalog (`P1-3`, `catalog.ts`, `whatsapp-cloud.service.ts`)**:
   - Replace the hardcoded 11-item `WHATSAPP_MAPPABLE_EVENTS` array with dynamic catalog discovery from `NotificationRegistryService.listEvents({ includeInactive: false })` filtered to events supporting `'WHATSAPP'`.
   - In `WhatsAppCloudService.saveMapping`, validate `bodyParamCount` compatibility and template status immediately on save and return clear validation feedback (`fieldIssues`) before runtime sends fail.
   - Add an admin **Send Test WhatsApp** endpoint on workspace `WHATSAPP_CLOUD` (`POST /workspaces/:workspaceId/integrations/whatsapp/:id/test-message`) reusing `WhatsAppCloudService.send` with diagnostic Meta error reporting.
3. **Unified Alerts, Wallet & Notification Hub Summary Endpoint (`WorkspaceNotificationsController` / `PortalService`)**:
   - Add `GET /workspaces/:workspaceId/notifications/alerts-wallet-overview` (or combined hub payload respecting `notifications.manage`, `integrations.read`, `billing.view` flags) returning:
     - Wallet balances (`CASH`, `PREPAID`, `PROMO`), `alertMinor`, active `NOTIFICATION` spend control (`paused`, `monthlyBudgetMinor`, `monthlyUsedMinor`)
     - Active `UsageRate` unit pricing (`whatsapp_messages`, `platform_email_messages`, `platform_push_messages`) + plan included allowances remaining
     - Official vs Customer Own WhatsApp (`WHATSAPP_CLOUD`) & Email (`SMTP`) connection health, webhook status, and selected `channelMode`
     - Last 30 days delivery & cost breakdown split cleanly by `INTELLIX_OFFICIAL` vs `WORKSPACE_OWN`!
4. **Update `navigation-registry.constant.ts` & OpenAPI Contracts (`contracts/api/openapi.json`)**:
   - Register unified Admin route (`/alerts-wallet` or `/settings/notifications?view=...`) cleanly alongside `billing` / `notifications` / `integrations` permissions, and re-export OpenAPI schemas.

---

### Phase 3 — Web Admin "Alerts, Wallet & Notifications" Experience (`web-frontend/`)
1. **Create Unified Admin Alerts, Wallet & Notification Hub (`/alerts-wallet` + upgraded `/settings/notifications`)**:
   - Build a cohesive, well-structured admin workspace center combining:
     - **Tab 1 — Wallet, Alerts & Spend Caps**: Cash/Prepaid/Promo balances, one-click Recharge modal, editable **Low-Balance Alert Threshold** (`alertMinor`), Notification Monthly Budget Cap & Pause toggle, Live Channel Pricing Card (Intellix.Bot Official rates vs `$0` BYO), and 80%/100% quota warning configuration.
     - **Tab 2 — Messaging Channels (Intellix.Bot Official vs Your WhatsApp API)**: Clear radio/card chooser for WhatsApp (`Intellix.Bot Official Channel` vs `Your Own WhatsApp Business API` vs `Your Own with Official Fallback`) and Email (`Intellix.Bot Official` vs `Your SMTP`), plus inline embedded **WhatsApp Business Cloud API Setup Wizard** (WABA ID, Phone ID, Access Token, App Secret, Webhook copy rows + health status, Sync Templates button, Test Send tool, and Dynamic Event-to-Template mapping across all workspace events). Keep `/integrations?open=WHATSAPP_CLOUD` deep-link working via shared `MessagingPanels` components with zero code duplication!
     - **Tab 3 — Alert Rules & Escalations**: Scoped rules builder, task/milestone/approval deadline reminders, and multi-level escalation policies.
     - **Tab 4 — Event Matrix, Quiet Hours, Branding & Templates**: All existing `WorkspaceNotificationSettings` controls refactored into clean sub-sections (no duplicate state logic).
     - **Tab 5 — Delivery History, Cost & Usage**: Unified delivery & wallet transaction log showing `Official (Charged ₹X)` vs `Own WABA (Free)` badges, error telemetry, and retry buttons.
2. **Permission-Safe Partial Views**:
   - Gracefully gate sub-actions based on `hasPermission('notifications.manage')`, `hasPermission('integrations.manage')`, and `hasPermission('billing.manage')` so an admin holding only notification rights can still adjust rules/routing without crashing on billing recharge buttons (or vice versa).
3. **Clear Personal vs Workspace Separation**:
   - Keep `/account?tab=notifications` strictly for personal preferences, opt-out consents, quiet hours, and push devices, with a one-click jump back to workspace Alerts & Wallet for admins.

---

### Phase 4 — Mobile Admin Parity (`mobile-frontend/`)
1. Regenerate OpenAPI client (`npm run generate:api`) and confirm `check:api-drift` passes.
2. Enhance [BillingScreen.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/billing/BillingScreen.tsx) & `moreHub.ts` / Admin screens so workspace admins (`notifications.manage` / `billing.read` / `integrations.read`) can:
   - View Alerts & Wallet summary (`balance`, `alertMinor`, low-balance alert banner, `NOTIFICATION` spend cap/pause status, Official vs Own WhatsApp active channel badge).
   - Toggle Official vs Own WhatsApp channel mode / pause-resume spend controls / update `alertMinor` (or surface clear deep link / web handoff only for payment gateways that require web checkout).

---

### Phase 5 — Verification Gates & Persistent Memory Synchronization
1. **Backend Tests**:
   - Add Jest unit + PG16 E2E specs verifying:
     - Zero free-send bypass when `WHATSAPP_CLOUD` in `CONNECTED`/`ERROR` fails over to Official with `$0` wallet / paused spend control / exceeded budget (`P0-1`).
     - Webhook verification handles unequal token lengths without throwing 500 (`P0-2`).
     - `CentralWalletService` commit crosses `alertMinor` -> fires idempotent `billing.alert` + resets when recharged (`P0-3`).
     - `WORKSPACE_OWN` mode succeeds when platform `WHATSAPP_INTELLIX` is disabled unless emergency kill switch is set (`P0-4`).
     - Explicit `whatsappChannelMode` switches cleanly between `INTELLIX_OFFICIAL`, `WORKSPACE_OWN`, and `WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK` (`P1-1`).
     - Dynamic template mapping accepts Attendance/HRMS/Escalation events and rejects param-count mismatches on save (`P1-3`).
     - Cross-channel `triggerFallback` re-renders target channel templates (`P1-5`).
   - Run `npm --prefix backend run build` and relevant Jest unit & E2E suites.
2. **Web & Mobile Verification**:
   - Run Web `tsc --noEmit`, unit tests, and `next build`.
   - Run Mobile `check:api-drift`, `check:permissions-drift`, `typecheck`, `eslint`, and Jest unit suites.
3. **Persistent Memory Sync (`AGENTS.md` §2 Step 3)**:
   - Update `.ai/{PROGRESS,CURRENT_TASK,DECISIONS,KNOWN_ISSUES,NEXT_STEPS,HANDOFF}.md` and `CHANGELOG.md` with post-final-edit test counts and migration notes.
```
