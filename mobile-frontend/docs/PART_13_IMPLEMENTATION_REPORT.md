# Part 13 (repo unit 13) — Notifications, Push and Announcements

**Date:** 2026-12-04 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 4 of 10, first half (built after Part 5 by owner request). **Builds on:** Part 8 realtime client and outbox, Part 15 sign-out.

Sources read: `backend/src/modules/notifications` (service, device registry, event registry), `realtime/gateways/realtime.gateway.ts`,
`saas/platform/announcements.service.ts`, `saas/customer` (announcement consent). Every route is checked against
`contracts/api/openapi.json` (`tests/unit/part13/contract-part13.test.ts`, 27 bindings). Shapes were confirmed on an isolated live API first;
schemas drop the actor's phone number, recipient ids, rule / escalation ids and deduplication keys.

## 1. Contract matrix

| Method & path | Mobile entry | Offline | Verified |
| --- | --- | --- | --- |
| GET `/notifications` (unreadOnly, isArchived, category, workspaceId, limit, offset) | Inbox tabs All / Unread / Mentions / Archived, type + workspace filters, paging | First page cached per tab + filter | Live |
| GET `/notifications/unread-count` · `/unread-by-workspace` | Home "Inbox" badge, inbox header, workspace switcher counts | — (server answer only) | Live |
| POST `/notifications/{id}/read` · `/unread` · `/archive` · `/restore` | Row buttons + swipe (read toggle left, archive toggle right) | **read and archive queue** (idempotent, DEC-149); unread / restore online | Live (incl. idempotent repeat) |
| POST / DELETE `/notifications/{id}/snooze` | Row "Snooze" (1 h, 3 h, tomorrow 9:00, next week; remove) | Online | Live |
| POST `/notifications/read-all` (?workspaceId) | "Mark all read" (this workspace or all) | Online | Live |
| GET / PATCH `/notifications/preferences` | Settings → category × channel matrix (In app, Email, WhatsApp, Push; all or this workspace) | Online | Live |
| GET / PATCH `/notifications/quiet-hours` | Settings → quiet hours (24-hour times, IANA zone checked by the app) | Online | Live |
| GET / PUT `/notifications/consents` | Settings → messages outside the app | Online | Probe |
| GET `/notifications/push-status` | Push state ("server-off") | — | Live (probe) |
| POST / GET `/notifications/devices` · DELETE `…/{id}` | **Native token route** (providerType FCM / APNS); settings device list | Online | Live |
| POST / GET `/push/subscriptions` · DELETE `…/{id}` | Browser Web Push keys only: bound in the contract test, never called (a test enforces it) | — | Contract |
| GET `/me/announcements` · POST `…/{id}/dismiss` · GET / POST `…/preferences` | Home announcement cards; settings → product announcements | Hidden on failure | Probe |

## 2. Push

| Topic | Behaviour |
| --- | --- |
| Native module | `@react-native-firebase/messaging` (or an equivalent `NativeModules.AtmpPush`) is **PROPOSED** and absent (no native projects, MOB3-001). `pushAdapter.ts` refuses safely and Settings says **"Push not available in this build"**; the inbox, counts and live updates keep working over REST and the socket. |
| Registration | `pushRegistration.reconcile()` runs on sign-in and every confirmed workspace switch. It never prompts by itself; Settings primes ("Get a notification on this device when…") and asks only when the person taps Turn on. Denied / blocked permission is shown with a device-settings link. |
| Idempotence | The server upserts device tokens by token, so re-registering is safe and moves the token to whoever is signed in. |
| Rotation | A token refresh registers the new token, then removes the old record. |
| Sign-out | New `sessionManager.registerSignOutTask`: the device record is deleted **before** local data is purged; each task gets 3 s and failures are ignored, so sign-out always completes (live: a refused unregister does not throw). |
| Taps | `onNotificationOpened` / `getInitialNotification` keep only `resourceType`, `resourceId`, `workspaceId` (id-shaped) and go through the same resolver as inbox taps. |
| Secrets | The token is never stored or logged; only the server's device id is kept in memory. |

## 3. Realtime, taps and safety

- `notification.*` events go to the person's own room (`user:{id}`, joined by the server on connect); confirmed in `realtime.gateway.ts` and live with the app's own `RealtimeClient` over Node's WebSocket.
- Events only trigger a re-read: counts from `/unread-by-workspace`, inbox first page merged by id. A repeated `eventId` is accepted once (`SeenEvents`, bounded), so duplicates can't double-refresh or duplicate rows.
- Tap → `notificationTarget()` (task, project, approval, idea, leave, report, checklist; the server stores upper-case types like `TASK`) → `openAcrossWorkspaces()`: same workspace opens; another workspace **asks, then switches** and the target opens only after that workspace is confirmed (`openTarget.ts` pending target); a workspace you were removed from gets "You no longer have access"; a deleted entity lands on the screen's own not-found state (live).

## 4. Checks

See the unit 14 report for the shared gate. Unit 13: 2 suites, **49 tests**. Live `tests/integration/live-part13.test.ts` **5/5** on
`task_management_mobile13_test`: assign work to a second identity → live `notification.created` received, redelivery counted once → inbox
item → opens its task → mark read lowers the authoritative per-workspace count (idempotent repeat leaves it) → archive / restore / snooze /
someone else's read refused (404) / read-all to 0 → quiet hours and preferences → device registered and removed through the native route;
stale-session unregister refused without breaking sign-out → deleted task and removed member end on safe destinations.

Open items: MOB13-001…004 (`.ai/KNOWN_ISSUES.md` §34).
