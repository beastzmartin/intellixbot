# Centralized Enterprise Notification Management System

> **Status**: Implemented across Backend & Web Frontend; Mobile push & device registration APIs ready (Mobile UI pending Phase 9 Mobile Master Prompt).  
> **Architecture Standard**: Server-authoritative, durable PostgreSQL-backed transactional delivery engine with multi-tenant workspace isolation and 3-tier deterministic policy precedence.

---

## 1. System Architecture Overview

All modules emit notifications through a single centralized control plane (`NotificationEngineService`) instead of sending standalone emails, WhatsApp messages, or push notifications inside domain services.

```
Domain Action / Outbox / Cron Sweep
        │
        ▼
NotificationEngineService.dispatch(ctx)
  ├─► NotificationRegistryService      (78 built-in extensible events)
  ├─► NotificationRuleService          (AND / OR visual conditions + priority order + stopOnMatch)
  ├─► NotificationRecipientService     (18 recipient roles, workspace membership, private resource checks)
  ├─► NotificationPolicyService        (Platform -> Workspace -> Scoped Rule -> Personal + Quiet Hours IANA)
  ├─► NotificationTemplateService      (HTML XSS escaping, variable checks, branding, WhatsApp lock)
  └─► NotificationDeliveryService      (Durable PG queue, exponential backoff, primary/fallback failover)
        ├─► IN_APP      -> notifications + Outbox -> RealtimeGateway (/realtime user:{userId})
        ├─► EMAIL       -> SmtpTransportService (SSL/TLS / STARTTLS / Multi-provider Primary + Failover)
        ├─► WHATSAPP    -> IntellixAPI (Meta v19.0 configurable, approved templates, OTP auth isolated)
        ├─► WEB_PUSH    -> PushTransportService (RFC 8291/8292 VAPID — disabled until keys + registrations)
        └─► MOBILE_PUSH -> PushTransportService (FCM JWT / APNs — disabled until credentials + tokens)
```

---

## 2. Deterministic Control Precedence

Evaluation order enforced server-side in `NotificationPolicyService.evaluateDeliveryPolicy`:

1. **Level 1 — Platform Super Admin Restrictions**: Global channel toggle (`NotificationChannelConfig` where `scopeKey = 'PLATFORM'`), emergency kill switch (`isForcedDisabled`), workspace override (`scopeKey = workspaceId`), and global event classification (`isPlatformEnabled`, `isPlatformMandatory`).
2. **Level 2 — Workspace Policy & Event Matrix**: Workspace-wide enablement (`NotificationWorkspaceSetting`), per-event matrix (`NotificationWorkspaceEventConfig`), channel routing mode (`ALL_SELECTED`, `PRIMARY_ONLY`, `PRIMARY_WITH_FAILOVER`), daily/monthly quotas, and workspace quiet hours fallback.
3. **Scoped Visual Automation Rules**: `NotificationRule` (`WORKSPACE` / `DEPARTMENT` / `PROJECT`) with `AND` / `OR` conditions evaluated deterministically in `priorityOrder`.
4. **Level 3 — Individual Preferences & Consent**: Per-user & per-workspace overrides (`NotificationUserPreference`), quiet hours & DND (`NotificationQuietHours` using IANA timezone conversions), email digest frequency (`INSTANT`, `DAILY_DIGEST`, `WEEKLY_DIGEST`), and explicit channel consent ledger (`NotificationConsent`: `OPTED_IN` / `OPTED_OUT`).

### Non-Negotiable Safety Boundaries
- A workspace can never enable a channel disabled or locked by the Platform Super Admin.
- An individual user can never disable `MANDATORY` events or enable channels unavailable to their workspace.
- Mandatory notifications still respect recipient privacy (`PRIVATE` ideas / `PRIVATE` projects), workspace active membership, provider restrictions, and explicit `OPTED_OUT` consent.
- WhatsApp OTP authentication (`authentication_template` via `IntellixService.sendAuthenticationOtp`) stays completely independent from notification preferences, quotas, and kill switches.
- Push channels (`WEB_PUSH`, `MOBILE_PUSH`) remain disabled until provider credentials and client registrations are configured.

---

## 3. SMTP & WhatsApp Operational Security

### SMTP Configuration (`/super-admin/notification-management` → **SMTP Configuration**)
- Credentials (`password`) are encrypted at rest via `SecretBoxService` (AES-256-GCM bound to `notification-provider:{key}`) and NEVER returned in GET/PUT responses, audit snapshots, or application logs.
- Supports `SSL/TLS` (port 465), `STARTTLS` (port 587), and custom relays, plus Primary + Fallback SMTP provider promotion and automatic failover (skipping ambiguous timeout retries to prevent duplicate mail).
- SMTP `250 OK` sets delivery status strictly to `ACCEPTED`, distinguishing mail-relay acceptance from confirmed delivery webhooks (`DELIVERED` / bounce `FAILED`).

### WhatsApp IntellixAPI Configuration (`/super-admin/notification-management` → **WhatsApp API**)
- Endpoint structure: `POST {apiBaseUrl}/{apiVersion}/{phoneNumberId}/messages` (default base `https://crmapi.intellixapi.com/api/meta`, configurable version `v19.0`).
- Approved template locking: Platform Super Admin manages approved WhatsApp templates (`providerTemplateName`, `providerCategory`, header/body/button parameter mappings, `isLocked: true`). Workspace Owners cannot alter approved WhatsApp template bodies.
- Inbound Webhooks (`GET/POST /api/v1/webhooks/notifications/whatsapp`): Validates `hub.verify_token` and HMAC-SHA256 `X-Hub-Signature-256`, enforces monotonic delivery status (`SENT -> DELIVERED -> READ`), deduplicates replays (`notification_webhook_events`), and processes `"STOP"` opt-out keywords automatically into `NotificationConsent`.

---

## 4. Database Schema Models

Migration `20261205000000_centralized_notification_management_system`:
- `notification_events`, `notification_providers`, `notification_channel_configs`
- `notification_templates`, `notification_template_versions`
- `notification_workspace_settings`, `notification_workspace_event_configs`, `notification_user_preferences`
- `notification_rules`, `notification_rule_conditions`, `notification_rule_actions`
- `notification_deliveries`, `notification_delivery_attempts`, `notification_schedules`
- `notification_escalations`, `notification_escalation_states`
- `notification_webhook_events`, `notification_usage`, `notification_consents`
- `notification_device_tokens`, `notification_audit_logs`
- Additive extensions on `notifications`, `notification_preferences`, `notification_quiet_hours`, and `task_reminders`.

---

## 5. Production Deployment Checklist

1. Ensure `AUTH_ENCRYPTION_KEY` (32+ bytes hex/base64) is set persistently in environment secrets before saving SMTP/WhatsApp/Push credentials in DB.
2. Apply pending Prisma migrations: `cd backend && npx prisma migrate deploy`.
3. Configure SMTP primary/fallback servers in Super Admin **Notification Management → SMTP Configuration**, verify DNS SPF/MX, and send a test email.
4. Configure IntellixAPI WhatsApp credentials and approved notification templates in **Notification Management → WhatsApp API**; point Meta/Intellix webhook callback URL to `https://<api-host>/api/v1/webhooks/notifications/whatsapp`.
5. Keep Web Push & Mobile Push disabled until VAPID keys and Mobile Push (`FCM`/`APNs`) credentials + mobile client builds are onboarded.
6. Monitor queue depth, dead-letter failures, and daily/monthly quotas from **Notification Management → Overview / Message Queue / Usage & Limits**.
