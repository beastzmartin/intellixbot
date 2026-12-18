# Mobile Parts 7 & 8 — Attendance & Location Intelligence

Date: 2026-12-18 (after Mobile Parts 1–6). Uncommitted, not pushed, not deployed. **No physical device,
emulator, simulator, background-tracking or battery test was performed** (no Android SDK, Xcode or
CocoaPods on this Mac; preview launcher blocked by macOS folder access). Biometric/fingerprint devices
remain on hold as instructed.

Parts 1–6 re-verified first: mobile Jest 101 suites / 1,473 tests passing (unchanged baseline).

## Part 7 — Attendance

### Audit result
The native attendance module is extensive and matches the backend closely. Mobile calls: check-in/out,
break start/end, my unresolved punches, capabilities, offline sync, selfie upload, capture challenges,
trusted devices (own + review), verification reviews and appeals, verification timeline, settings,
privacy and location consent, punch events, my allowances / team overview (policies), command center
(overview, live board, org breakdown, exceptions, records, filters, employee), calendars (employee,
heatmap, matrix, day detail), corrections and decisions, unified approvals (decide, resubmit, withdraw,
comments), disputes, missing-punch queue and resolve, supervisor roster and marking, field workforce
(overview, board, locations, authorizations, visits with travel/check-in/complete/supervisor-verify);
HRMS roster view/acknowledge, open-shift claims, conflicts, coverage, availability; leave apply and
approvals; payslips (HRMS).

| Area | Status |
| --- | --- |
| Check-in/out, multiple sessions, breaks, overtime display | working |
| GPS/geofence, selfie, QR (expo-camera since Part 1), remote, supervisor marking | working |
| Offline attendance (outbox, idempotency, encrypted store) | working |
| Corrections / regularization, unified approvals, missing punches | working |
| History & calendars, manager command center | working |
| Shifts & roster: view, acknowledge, open-shift claim | working |
| Roster editing/publishing, shift configuration | Web only |
| Attendance policy & geofence administration | Web only (registry "Web-only by design") |
| Payroll period prepare/lock/reopen | Web/HRMS (server enforces locks) |
| Biometric devices | on hold |

### Server-side rules verified (A3, A6, A16, A18)
- **No weaker method (A3):** GPS, QR and selfie requirements come from the resolved policy
  (`gpsMode`, `qrVerificationMode`, selfie requirement), not from the method the app claims; the
  requested work mode is checked against `allowedWorkModes` and `allowRemoteCheckIn`; stale or future
  GPS timestamps and mocked locations are handled per policy (`attendance.service.ts`).
- **Encrypted queues (A16/B15):** attendance events use the outbox and location readings use
  `@atmp/location_buffer/v1/`; both are on the encrypted store's sensitive list, and plaintext copies
  are removed after migration.
- Payroll period locking re-verified on PostgreSQL; QR replay/expiry and offline replay suites could not be re-run this session (see Tests).

### Bugs fixed
None found in attendance during this pass. No attendance code was changed.

## Part 8 — Location Intelligence

### Audit result
Tracking engine: records only while the server authorises (policy, consent, schedule, not paused);
one engine per account + workspace, stopped on sign-out and workspace switch; buffered readings with
client ids (idempotent upload, settled ids dropped); adaptive moving/stationary intervals; failed fixes
reported as device status, never invented; background use goes through the native foreground service /
iOS Always permission (not verified on a device). Employee screen: status, policy, disclosure/consent,
pause/resume, own journey, gap reporting. Manager screen: people in scope with status, reading age,
accuracy, battery.

### Added
- **Manager journey history (B9/B10)** in the Team location person sheet: Today / 7 days, stops,
  journeys and no-data periods from the existing audited `people/{userId}/history` endpoint; shown only
  with `location_intel.history_view` (new `locationIntel.history` capability); the server checks scope
  and writes `location.history.viewed`. The sheet states that the view is audited.
- **Shared `JourneyHistory` component** used by My Tracking and the manager view.

### Fixed
- **Distance shown as fact (B11):** journeys and totals now say "Estimated distance" / "about …", and
  the footnote states it is not verified mileage and how many low-accuracy and flagged readings were
  excluded (the server excludes them: `segmentation.ts`). Truncated history now says so.

### Verified, not changed
Duplicate/out-of-order points (client ids, server de-dup), geofence entry/exit de-duplication on replay,
manager scope, workspace isolation, consent withdrawal stops recording, erase on request, CSV export
scope and audit — all in `location-intelligence-postgres` (10/10 after migrating its test database).

### Not done (honest)
Live map and route playback (no approved map SDK on mobile; Web has them), heatmap, field analytics,
battery measurement, background-execution verification on real devices.

## Shared backend changes
None in this part.

## Tests
| Suite | Result |
| --- | --- |
| Mobile new `mobile-p78-location-journey.test.tsx` | 4/4 |
| Backend PG `location-intelligence-postgres` | 10/10 (its DB `task_management_location_intel_test` needed `prisma migrate deploy`) |
| Backend PG `attendance-final-reconciliation-part04` (payroll lock) | pass |
| Backend PG `attendance-qr-part04`, `attendance-offline-part04` | **not verified**: under the normal config they no longer compile (type error in `dashboard-registry.constant.ts`, edited by another writer today); with type checks off the QR run ran out of memory and the offline setup timed out while another session ran Jest |
| Mobile full suite | 102 suites, 1,477 tests passed, 0 failed |
| Mobile tsc / ESLint errors / permission drift | 0 / 0 / OK |
| Android / iOS builds, devices, battery | not run |

## Remaining blockers
1. Device QA: permissions (approximate, denied, revoked), background tracking on Android 14 / iOS 17,
   battery measurement, GPS simulation for geofence boundaries.
2. Map SDK decision (`react-native-maps` is PROPOSED, not approved) for live map and route playback.
3. Roster editing and attendance policy administration on mobile, if wanted.
