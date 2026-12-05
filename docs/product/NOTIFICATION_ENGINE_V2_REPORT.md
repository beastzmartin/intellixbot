# Notification Engine V2 — report (2026-12-04)

Scope: upgrade of the existing notification system (no duplicate module).
Status: **partially complete**. What is done is listed with how it was
verified; what is not done is listed under "Not done".

## 1. Audit summary (what already existed)

The engine already had: an event registry (~110 events across tasks,
approvals, projects, people, ideas, reports, workspace/billing/AI), a
transactional outbox, a durable delivery queue with retries, backoff and
dead-letter, platform → workspace → user policy layers, quiet hours and
digests, consent ledger, encrypted provider credentials (SMTP primary and
fallback, IntellixAPI WhatsApp, Web Push VAPID, FCM), a rule builder with
conditions and simulation, escalation policies, templates with versions,
usage and quota accounting, webhooks and an audit log, plus web and mobile
inboxes and admin pages.

Gaps found and addressed in this pass:

| Gap | Severity |
| --- | --- |
| No teams, department sub-tree, skip-level, direct/indirect reports, all-members, permission groups or client contacts as audiences; no exclusions; no preview with reasons | High |
| Push acceptance counted as `DELIVERED` in usage stats (spec forbids) | High |
| FCM: bare message (no Android/APNs blocks, TTL, collapse), weak error mapping (any failure retried, invalid tokens kept), no token caching, connection test only counted devices, no real test push | High |
| iOS registrations defaulted to raw `APNS` tokens, then sent to FCM (always fails) | High |
| `GET /notifications/devices` always returned 400 (`:id` route declared first) | High (pre-existing) |
| `push-status` never returned the VAPID public key, so browsers could not subscribe; no service worker | High |
| Web rule builder had no recipient picker (always assignee + admins) and no push channels | Medium |
| Web inbox: lowercase resource checks (Open links never shown), request per keystroke, mentions = one category | Medium |
| No acknowledgement, no per-item mute | Medium |
| Hardcoded "IntellixBot" in private push copy | Low |

## 2. Architecture changes

- **Audience engine** (`backend/src/modules/notifications/constants/notification-audience.ts`,
  `notification-recipient.service.ts`): `AudienceSpec` = teamIds,
  departmentIds (+ includeSubDepartments), permissionKeys, clientIds,
  exclude {userIds, roleKeys, recipientTypes, departmentIds, teamIds,
  externalUsers}. New recipient types: `ALL_WORKSPACE_MEMBERS`,
  `SELECTED_TEAMS`, `TEAM_LEADERS`, `SELECTED_DEPARTMENTS`,
  `DEPARTMENT_HEADS`, `SKIP_LEVEL_MANAGER`, `DIRECT_REPORTS`,
  `INDIRECT_REPORTS`, `PERMISSION_GROUP`, `CLIENT_CONTACTS`. Resolution runs
  at delivery time against live membership; every candidate still passes the
  existing access check (workspace membership, private projects, guest
  allow-lists). `resolveRecipientsDetailed` returns excluded people with
  reason codes. Limits: 200 selector ids, depth 10 reporting walk, 5,000
  recipients, 2,000 members scanned for permission groups.
  Teams are organization-scoped; only teams of the workspace's organization
  resolve. Clients only receive events in `CLIENT_FACING_EVENT_KEYS`, only
  for projects their client is linked to with an active, user-linked row.
- **Audience preview** (`notification-audience.service.ts`): recipients,
  reachable channels per person (email/phone present, active devices, opt-out,
  workspace channel availability), excluded people with readable reasons,
  warnings for empty selectors.
- **FCM HTTP v1** (`push-transport.service.ts`): `buildFcmMessage` (Android
  priority/TTL/collapse/channel/badge; APNs priority, push type, expiration,
  collapse id, thread, category; data-only background mode),
  `classifyFcmError` (UNREGISTERED, SENDER_ID_MISMATCH, invalid token →
  expire token; THIRD_PARTY_AUTH_ERROR/401/403 → config; 429/5xx → retry with
  Retry-After), OAuth token cache, Application Default Credentials via the
  metadata server, `verifyFcmCredentials` (validate-only send).
- **Delivery** (`notification-delivery.service.ts`): privacy-safe push
  (`buildMobilePushMessage`: generic copy for private items, routing ids only
  in data, per-item collapse, TTL from expiry, high-priority channel for
  HIGH/URGENT); push status `ACCEPTED`, never `DELIVERED`, until an app
  receipt; retry only on retryable errors, otherwise terminal + fallback;
  raw APNs tokens skipped with a reason; muted items suppressed
  (`RESOURCE_MUTED`) unless mandatory; stale registrations (60 days) expired
  in the retention run.
- **Devices** (`notification-device.service.ts`): iOS defaults to FCM,
  Firebase Installation ID and environment stored, one active token per
  installation (also revokes the previous account's token on account switch),
  20 active devices per person, browser subscriptions validated (HTTPS
  endpoint and keys), `confirmPushReceipt`.
- **Inbox** (`notifications.service.ts`): `view` = all / unread / mentions
  (category MENTION or `*.mentioned`) / important (HIGH, URGENT or mandatory)
  / needs_ack, `module` and `resourceType` filters, acknowledgement (syncs all
  devices through the existing outbox event), mutes.

## 3. Migration

`backend/prisma/migrations/20261220000000_notification_engine_v2/migration.sql`
(additive only; existing rows keep behaving as before):
`audience_json` on `notification_workspace_event_configs` and
`notification_rule_actions` (default `{}`); `requires_ack`,
`acknowledged_at` on `notifications`; `installation_id`, `environment` on
`notification_device_tokens`; new table `notification_mutes`. Verified with
`prisma migrate deploy` on a fresh PostgreSQL 16 database and
`prisma migrate diff` (no notification drift; the other drift lines predate
this work).

## 4. API changes (contract re-exported: `contracts/api/openapi.json`)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/workspaces/{id}/notifications/audience/options` | teams, departments, roles, clients (needs `notifications.manage`) |
| POST | `/workspaces/{id}/notifications/audience/preview` | AudiencePreviewDto (needs `notifications.manage`) |
| PUT | `/workspaces/{id}/notifications/events`, POST/PUT `rules` | items/actions accept `audience` |
| GET | `/notifications` | new `view`, `module`, `resourceType` |
| POST | `/notifications/{id}/acknowledge` | recipient only |
| GET/POST | `/notifications/mutes`, DELETE `/notifications/mutes/{muteId}` | own mutes only; item must be readable |
| POST | `/notifications/push/receipts` | recipient only; ACCEPTED/SENT → DELIVERED |
| POST | `/notifications/devices` | `installationId`, `environment`; WEB requires endpoint + keys |
| GET | `/notifications/push-status` | now returns `vapidPublicKey` when web push is on |
| POST | `/platform/notifications/providers/{id}/test-push` | sends to the calling admin's own devices only |
| PUT | `/platform/notifications/providers/{id}` | FCM: `credentials.serviceAccountJson` (split server-side, never stored whole), `config.credentialMode`, `environment`, `androidChannelId`, `defaultTtlSeconds` |

Dispatch context: `requiresAck?: boolean`.

## 5. Frontend and mobile

- Web inbox (`web-frontend/src/app/notifications/page.tsx`): views, debounced
  search, module and priority filters, grouping by item, acknowledge, mute,
  safe deep links (`src/lib/notifications/inbox.ts` rejects off-site links),
  paging, error and empty states.
- Web push: `public/notification-sw.js` + `src/lib/notifications/webPush.ts`
  (prompt only on a button press; receipts posted by an open tab).
- Personal settings: browser push switch, device list (last seen,
  environment), muted items.
- Workspace rules: `NotificationAudienceBuilder` (grouped audiences, teams,
  departments with sub-departments, permissions, clients, exclusions, live
  preview with reachable channels and exclusion reasons, exclude-from-preview);
  push channels added.
- Super Admin → Push: Firebase panel (key file paste, credential mode,
  environment, Android channel, TTL, check connection, test to my devices,
  last error).
- Mobile inbox: Important and Needs acknowledgement views, acknowledge, mute;
  Firebase adapter + bootstrap, receipts, installation id, iOS FCM default.
  See `mobile-frontend/docs/NOTIFICATIONS_PUSH_SETUP.md`.

## 6. Firebase setup and credentials needed

From the owner: a Firebase project ID and a service account key with the
Firebase Cloud Messaging API enabled (or ADC when the API runs on Google
Cloud); an APNs auth key uploaded in the Firebase console for iOS; Android
package name and iOS bundle id registered in Firebase; `google-services.json`
and `GoogleService-Info.plist` for the native builds; owner approval for the
`@react-native-firebase/*` packages. VAPID keys for browser push are generated
in the admin page.

## 7. Test results (after the final code edit)

- Backend: `tsc --noEmit` 0 errors in `src/` (errors only in the other session's `prompt4-*` test files); unit 52 suites, **494/495** (new `notification-engine-v2.spec.ts` 21/21; the failure and the non-compiling suite are Prompt 4 files, NV2-009); integration **7/7, 33/33**; PostgreSQL 16 E2E on disposable `task_management_notifv2_test`: new `notification-engine-v2-postgres` **12/12**, `prompt3-notifications-postgres`, `notification-management`, `cross-tenant-security` **19/19**; migration deployed from scratch and `prisma migrate diff` shows no notification drift.
- Web: `tsc` 0; `npm test` **185/185** (new `notification-center-v2.test.ts` 5/5); ESLint not configured in `web-frontend` (NV2-008).
- Mobile: `tsc` 6 errors, all the pre-existing test-fixture baseline; `jest` **1025 passed / 72 skipped** (new `notifications-v2/firebase-push.test.ts` 7/7, updated `part13/notifications.test.ts`); ESLint 0 errors on changed files; `check:api-drift` OK after `generate:api`; `check:permissions-drift` reports drift from backend permission changes made by the Prompt 4 session (not this work).
- Not verified: signed-in browser or device walkthrough, live FCM/Web Push/SMTP/WhatsApp, native push (no native projects).

## 8. Not done (and why)

- **Native push not runnable**: no Android/iOS projects (MOB3-001) and the
  Firebase packages are not installed; the adapter is tested against a fake.
  No push was sent to a real device.
- **No live FCM / SMTP / WhatsApp calls** in tests (no credentials here).
- **Not built in this pass**: workspace-level announcements with
  acknowledgement analytics (platform announcements exist), rule version
  history and conflict detection, scoped policy management for department
  heads / team leads, new digest types (team/manager/attendance summaries),
  analytics dashboard additions (receipt-based delivery rate, device health),
  workspace-owned FCM, localized (Hindi) templates, event-matrix audience UI
  (API supports it; the UI exposes audiences in rules).
- **Not visually verified** in a signed-in browser or on a device.
- Web ESLint is not configured in `web-frontend` (`next lint` asks to set it
  up), so web lint was not run.
