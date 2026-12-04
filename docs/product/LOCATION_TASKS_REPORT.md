# Location-Based Task Management — Delivery Report (2026-12-04)

Scope: Part 01 "Enterprise Location-Based Task Management" across `backend/`, `web-frontend/` and `mobile-frontend/`. Not committed; branch `feat/mobile-app`.

## 1. Audit: what existed and what was fixed

| Area | Found | Action |
|---|---|---|
| Task location rules | `tasks.requires_location_verification` + flat JSON `location_verification_config`; completion only | Kept the columns. The JSON is now versioned (`version: 2`): mode, site, checkpoints, thresholds. Version 1 configs are read unchanged. |
| Verification | `POST /tasks/:id/location/verify`, Haversine distance, `task_location_verifications` table | Reused the route and table and moved the logic into `TaskLocationService`. Fixed: client `capturedAt` was trusted (a future time counted as fresh), any task reader could verify, the boundary ignored accuracy, the radius had no upper bound, and nothing guarded against duplicates, replays or concurrency. |
| Exceptions | Request/review with `task.approve` | Reused. Added per-step exceptions, a ban on deciding your own request, compare-and-set decisions, and review of offline `PENDING_REVIEW` readings. |
| History privacy | Anyone with `task.read` saw every employee's coordinates | Coordinates, accuracy and distance are now shown only to the person and to reviewers. |
| Web | Pin picker (map, Nominatim address search, current location, manual coordinates) and a completion-only modal | Picker reused. Added a mode/checkpoint/saved-location editor, a task-drawer execution panel and a Locations settings page. |
| Mobile | `LocationPanel` plus an adapter for a non-existent `AtmpLocation` native module (fails closed) | Rewrote the panel for every step and state. The adapter falls back to browser geolocation in the web preview only (labelled `BROWSER`). Added an offline outbox kind. Native module spec documented. |
| Native projects | `mobile-frontend/ios` and `android` hold only `NATIVE_CONFIG.md` | No native code could be built here (see limitations). |

## 2. Modes and rules (server-enforced)

| Mode | Start (NOT_STARTED → ACTIVE) | Completion |
|---|---|---|
| `NONE` | — | — |
| `INFORMATIONAL` | — | — (shown with directions) |
| `START` | needs a successful check-in by an assignee | — |
| `COMPLETION` | — | needs a successful check-out plus required checkpoints |
| `START_AND_COMPLETION` | needs a check-in | needs a check-out plus required checkpoints |

- "Successful" means `VERIFIED` or `EXCEPTION_APPROVED`. The start gate runs on every status-change path (`PATCH /tasks/:id`, bulk operations, automations). Completion goes through the existing completion engine, which every completion path already uses.
- **Geofence decision** (`location-policy.ts` `decideReading`, server clock):
  1. Order of checks: permission → coordinates → capture time. A capture time more than 30 s ahead of the server gives `CLOCK_INVALID`.
  2. Then age → accuracy → OS mock flag → geometry.
  3. Geometry: `distance + accuracy ≤ radius` gives `VERIFIED`, `distance − accuracy > radius` gives `OUTSIDE_RADIUS`, and anything in between gives `UNCERTAIN` (never passed).
- **Bounds:** radius 20–5000 m (default 100), max accuracy 5–500 m (default 100), reading age 15–900 s (default 120), and at most 20 checkpoints. Version 1 tasks keep their old defaults (250 m accuracy, 300 s age, 10 m minimum radius).
- **Protections:** only assignees record location (or anyone with `task.update` when the task is unassigned), and closed tasks are refused.
  - **Duplicates:** checking in or out twice, or verifying a checkpoint twice, gives 409.
  - **Retries:** a repeated `clientEventId` returns the original record.
  - **Replays:** the same capture time and coordinates under a new id gives 409.
  - **Concurrency:** a per-(task, person) Postgres advisory lock serialises attempts.
- **Device source:** `requireMobileDevice` refuses readings declared as `BROWSER` with 422. The source is declared by the client (see limitations).
- **Offline:** when `allowOfflinePending` is set, a late reading sent with `queuedOffline` is stored as `PENDING_REVIEW` (never verified) and goes to the reviewer queue.

## 3. API (contracts/api/openapi.json re-exported)

New:
- `GET /tasks/{id}/location`: rules, progress and the caller's next step
- `POST /tasks/{id}/location/check-in` and `POST /tasks/{id}/location/check-out`
- `POST /tasks/{id}/location/checkpoints/{checkpointId}/verify`
- `POST /tasks/{id}/location/exceptions` (`reason`, `phase`, `checkpointId?`)
- `GET|POST /workspaces/{id}/locations` and `PATCH /workspaces/{id}/locations/{locationId}` (edit, archive or restore, with `expectedVersion`)
- `GET /workspaces/{id}/location-tasks/nearby?latitude&longitude&radiusMeters`: open tasks assigned to the caller only; the point is not stored
- `GET|PUT /workspaces/{id}/location-settings` (retention days) and `POST /workspaces/{id}/location-settings/purge`

Kept (same paths, now on the new service): `/location/verify` (new optional `phase`, `checkpointId`, `isMocked`, `queuedOffline`, `clientEventId`, `deviceHint`), `/location/exception`, `/location/exception/review` (new optional `verificationId`), and `/location/verifications`.

Permissions:
- Saved locations: `task.read` to list and `settings.update` to manage.
- Retention: `settings.read` to view and `settings.security` to change or purge.
- Exceptions: deciding needs `task.approve`.

## 4. Database (migration `20261217000000_task_location_management`, additive)

- `task_location_verifications` gains:
  - `phase` (default `CHECK_OUT`, so old rows keep their meaning), `checkpoint_id`, `device_source`
  - `client_event_id`, with a unique index on (task, user, event id)
  - `margin_meters`, `risk_flags`, `is_mocked`, `queued_offline`, `coordinates_purged_at`
- New tables: `workspace_locations` and `workspace_location_settings`. Rollback SQL is in the migration file.
- Tasks copy a saved location's coordinates when it is chosen, so editing or archiving it never changes existing tasks or their history.
- Applied to the local `task_management_dev` and `task_management_test` databases.

## 5. Privacy

- No background tracking anywhere. One reading per button press, and only foreground permission is documented for native.
- Activity entries carry no coordinates. History hides other people's positions from non-reviewers.
- Retention (default 365 days, 7–3650) erases captured coordinates, accuracy, distance and device hints. The outcome record stays for audit. A daily sweep runs, and an administrator can purge on demand. Changes are audit-logged.
- Offline readings sit in the phone's outbox (AsyncStorage, not encrypted) until they sync. That only happens on tasks that allow offline readings, and the person is told the reading is not verified.

## 6. Feature parity

| Capability | Backend | Web | Mobile |
|---|---|---|---|
| Configure mode, site, checkpoints, thresholds | ✅ validated and clamped | ✅ Add/Edit Task editor | ⛔ not added (mobile task editor has basic fields only, DEC-139) |
| Site from current location / map pin / address search / coordinates / saved location | ✅ saved-location resolution | ✅ all five | — |
| Saved locations CRUD and archive | ✅ | ✅ Settings → Locations | list via API only (no screen) |
| View location and directions | ✅ | ✅ drawer panel | ✅ detail panel (Apple Maps / geo: / Google) |
| Check in / checkpoints / check out | ✅ | ✅ browser geolocation, labelled `BROWSER` | ✅ native module when present; browser in web preview |
| Start blocked until check-in | ✅ all status paths | ✅ server error shown | ✅ server error shown |
| Completion blocked until check-out and checkpoints | ✅ | ✅ gate modal | ✅ completion sheet |
| Mobile-only enforcement | ✅ | ✅ "use your phone" message | ✅ refuses browser preview readings |
| Exceptions request / review | ✅ | ✅ | ✅ |
| Offline pending readings | ✅ `PENDING_REVIEW` | — (online only) | ✅ outbox `location.reading` |
| Nearby tasks | ✅ | ⛔ no screen | ⛔ no screen |
| Retention settings and purge | ✅ | ✅ | — |
| States: acquiring, denied, services off, inaccurate, stale, uncertain, mock, verified | ✅ | ✅ | ✅ with Open settings |

## 7. Test results (2026-12-04)

- Backend `tsc --noEmit`: 0 errors. Unit and integration: **50/50 suites, 459/459 tests**.
  - New `task-location-policy.spec.ts`: 14 tests.
  - `part08b` spec updated: no self-review.
- Backend PostgreSQL E2E `task-location-postgres.e2e-spec.ts`: **10/10**. It covers:
  - normal tasks unchanged; config validation; saved locations, snapshots and version conflicts
  - the full check-in → start → checkpoint → check-out → complete flow, with every failure status
  - mobile-only enforcement; idempotent retry, duplicate and replay protection
  - two simultaneous check-ins (exactly one wins); exceptions and self-review
  - offline pending; legacy flat config; nearby; retention purge; coordinate privacy
- Other suites:
  - `tasks-postgres`: 9/10. The failure is the existing QA-003 (phone-only registration test).
  - `part08b-http`: fails at its first request with 403 on the last commit too (KNOWN_ISSUES §39).
- Web `tsc --noEmit`: 0 errors. `npm test`: **167/167**, including the new `task-location.test.ts` (7 tests).
- Mobile `npm test`: **52 suites passed, 12 skipped (1003 passed, 72 skipped)**, including the new `tests/unit/location/task-location.test.ts` (11 tests). `tsc`: only the 6 known baseline fixture errors. ESLint on changed files: 0 errors.
- **Not done:**
  - No browser walkthrough of the new screens. The isolated stack (API :4105, web :3105 on the test database) was started, but the screens were not checked by Claude.
  - No real Android or iOS device test, because no native project exists in the repo.

## 8. Known limitations

1. **GPS is not spoof-proof.** Coordinates, accuracy, capture time, `deviceSource` and mock flags all come from the client. The server only applies conservative rules, using its own clock, the accuracy circle, replay and duplicate checks and the OS mock flag as a risk signal. A rooted or jailbroken device, or a modified client, can still fake a reading. No device-integrity attestation (Play Integrity / App Attest) is integrated; that would need an approved dependency.
2. **No native GPS module.** `AtmpLocation` is specified in `mobile-frontend/ios/NATIVE_CONFIG.md` §10 and `android/NATIVE_CONFIG.md` but not implemented (the repo has no Xcode or Gradle projects). Until it exists, the phone app records failed attempts and offers exceptions. Real-device testing is pending.
3. Exceptions use the existing location-exception review (`task.approve`), not the configurable approval-workflow engine.
4. Browser readings are often Wi-Fi or IP-assisted and may be much less accurate. The server's accuracy limit decides. Tasks that need phone GPS should use `requireMobileDevice`.
5. Address search uses the public OpenStreetMap Nominatim service that already existed in the picker. It is subject to its usage policy, and production should use an approved geocoder.
6. No background geofencing (deliberately). No nearby-tasks screen yet on web or mobile (API only). No mobile screens for configuring rules or saved locations.
7. The offline outbox stores coordinates unencrypted in AsyncStorage until sync.
8. The retention sweep is an in-process daily timer. With several backend instances, each one runs it; this is harmless, because the update is idempotent.
