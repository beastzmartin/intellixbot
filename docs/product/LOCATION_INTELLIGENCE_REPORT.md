# Location Intelligence & Workforce Tracking — Report

Status: built across backend, web and mobile; **partially verified** (see §9). Not committed.
Decisions: DEC-188 – DEC-193. Known issues: `.ai/KNOWN_ISSUES.md` §51 (LI-001 … LI-010).

## 1. What it is

A separate module with its own availability switch, permissions, API (`/workspaces/:id/location-intelligence/*`, `/platform/location-intelligence/*`), web section (sidebar entry **Location Intelligence**: Live map, Reports, Places, Exceptions, My tracking, Settings), Super Admin page and mobile screens (**My location tracking**, **Team locations**). It reuses auth, workspaces, departments, members, RBAC, attendance, Part 01 task locations and saved locations, the notification engine, the outbox/Socket.IO realtime path, the audit log, the report exporters and `SecretBoxService`. No billing.

## 2. Who can do what

Availability is layered; every request checks all of it on the server (`LocationAccessService`):

1. **Platform** (`location_platform_config`, Super Admin): module on/off; workspaces `ALL` (block list) or `SELECTED` (allow list, default) in `location_workspace_access`; longest retention; shortest interval; tile and geocoding providers.
2. **Workspace** (`location_workspace_config`, `location_intel.settings_manage`): on/off (default off), intervals, stale threshold, accuracy threshold, retention, stop detection, pause allowed, heatmap allowed, manager visibility (`SCOPE` / `ADMINS_ONLY`), disclosure text (a change bumps the version and needs fresh consent).
3. **Permissions** (new `LOCATION` category, `location_intel.*`): `tracked`, `live_view`, `history_view`, `places_manage`, `settings_manage`, `reports_view`, `reports_export`, `exceptions_review`. Defaults: Owner/Admin all; Manager and Department Head tracked + live + history + reports view + exceptions (scope TEAM / DEPARTMENT); HR Manager, Project Manager and Member tracked only. Viewer and guest roles get none.
4. **Scope.** Viewers see only people in their permission scope (reporting lines and managed departments, using the same helper as HR), intersected with active membership. Export uses the export scope ∩ the report scope.
5. **Self.** Everyone sees their own status, policy, disclosure and recorded history without any extra permission.

**Tracking a person needs all of:** module active, the `tracked` permission, an active policy assigned to them (member, department or role; highest priority wins, then member > department > role), consent to the current disclosure, not paused, and the policy's schedule (working hours / custom weekly windows in a time zone; between attendance check-in and check-out, at most 16 h when a check-out is missing; between a successful Part 01 task check-in and its check-out). **Each reading is accepted or refused by its own timestamp.** Readings outside the schedule are never stored.

## 3. Data model (migration `20261219000000_location_intelligence`, additive)

`location_platform_config`, `location_workspace_access`, `location_workspace_config`, `location_policies`, `location_policy_assignments`, `location_consents`, `location_tracker_states` (live state per person), `location_points` (bigint id, unique `(workspace, user, client_point_id)`, b-tree `(workspace, user, recorded_at)` and `(workspace, recorded_at)`, BRIN on `recorded_at`), `location_place_visits`, `location_geofence_events` (unique `dedupe_key`), `location_gap_reports`, `location_attendance_stamps`, `location_geocode_cache`, `location_provider_usage`. Places extend Part 01 `workspace_locations` (shape, polygon, geofence and alert flags, dwell, working hours, accuracy threshold, bounding box, project and client links), so task sites and places are one list.

## 4. Behaviour

- **Ingestion** (`POST me/points`, up to 500 per batch, rate limited). Validation; future timestamps (more than 30 s ahead) refused; readings older than 7 days or than retention refused; dedupe by client id; flags `LOW_ACCURACY`, `MOCKED`, `BUFFERED` (more than 2 min late), `IMPOSSIBLE_SPEED` (over ≈300 km/h after allowing for both accuracies; two consistent readings after a jump re-anchor). Flagged readings are kept and shown, never corrected; the live position never moves to an impossible jump. The response lists `settledClientPointIds`, so the device drops only what the server handled.
- **Live status.** `MOVING` / `STATIONARY` (speed ≥ 1 m/s or more than the stop radius moved in 10 min), `OFFLINE` (stale), `PAUSED`, `UNAVAILABLE` (no consent, no policy, or a device problem such as permission off), `OUTSIDE_SCHEDULE`. The socket event `location.live.changed` carries no coordinates or user ids; clients refetch the scoped REST view (throttled to once per 10 s per workspace).
- **History.** Stops (cluster within the stop radius for at least the stop minimum), journeys (distance only between consecutive recorded readings), and **missing segments**: any silence longer than max(stale threshold, 3 × stationary interval) is a `MISSING` item. Nothing is drawn as a route there, no distance is counted, and playback holds the last real reading (no interpolation). Viewing another person's history is audited.
- **Geofencing.** Circle or polygon (3–200 corners). A visit opens only when the whole accuracy circle is inside, and closes only when it is fully outside; straddling readings change nothing (same rule as DEC-160). Events are deduplicated per visit and type; dwell fires once. A visit whose data stops is closed `CLOSED_NO_DATA` at its last reading inside, never at a guessed time. Working-hours rules mark visits outside hours. Alerts go through the notification engine to the subject's reporting manager and department managers, each re-checked against `live_view` and scope.
- **Attendance.** `me/attendance/check-in|out` call the existing `AttendanceService` (its rules and permission) and stamp the reading with the nearest place (inside / distance).
- **Tasks.** `GET /tasks/:id/location-intelligence/visits` gives arrival, departure and duration of tracked assignees at the task site (task read access via Part 01, plus history scope). Location start/complete gates and exceptions stay in Part 01.
- **Exceptions.** Employees explain gaps (`me/gaps`; reason; up to 3 days within the last 30); reviewers with `exceptions_review` in scope accept or reject (rejection needs a note; no self-review); both steps notify.
- **Dashboard & reports.** Counts by status, distance, journeys, stops, moving time and time without data, site visits and average duration, comparison with the previous equal period, per person, per department, top places, frequent stop areas (about 110 m cells), recent geofence events, pending exceptions and suspicious readings. Heatmap only when the workspace allows it: cells of about 110 m with at least 3 readings, and opening it is audited. CSV (formula-neutralised, BOM) and PDF through the Report Center's `csvField` / `neutraliseFormula` / `generateUnicodeReportPdfBuffer`. Types: summary, journeys, visits, geofence events, attendance locations. Every export is audited.
- **Privacy & retention.** Consent per disclosure version (audited); employee pause when allowed (visible to managers, audited); erase a person's data (`settings_manage`, reason required, not your own, audited). A retention sweep every 6 hours deletes readings, visits and events past min(workspace retention, platform maximum) in batches, erases attendance stamp coordinates, clears the stale live position, closes visits silent for more than 12 hours, and prunes the geocode cache. Every config, policy and place change is audited with old and new values.
- **Providers.** Map tiles: `NONE` (plain grid, said on the map) or any `XYZ` raster tile URL with attribution. Geocoding: `NONE`, any Nominatim-compatible server (optional key, sealed with `SecretBoxService`), or Google Maps through the existing platform integration key. Lookups are cached per cell of about 11 m, counted per day, and stop at the daily limit. Routing providers: not implemented (LI-004).

## 5. Web

`/location-intelligence` (map-first live view: search, department and status filters with counts, grid clustering, accuracy rings, person panel with last reading, accuracy, speed, heading, battery, source, policy, device state and flags; realtime refetch plus a 30 s poll), `/people/[userId]` (history with playback at 10×/60×/300×, timeline, visits, attendance stamps, explained gaps, address lookup on demand, erase), `/places` (circle and polygon drawing on the map, alerts, dwell, working hours, accuracy, archive and restore), `/reports`, `/exceptions`, `/me` (the employee self-view), `/settings` (module switch, settings, disclosure, policies with member / department / role assignment). Super Admin: **Location Intelligence** under Platform Management. The map is our own Web Mercator SVG plus tile component (`GeoMap`); no new library.

## 6. Mobile

`TrackingEngine` (`src/features/location-intel/trackingEngine.ts`) runs at tenant level while the app is in the foreground. It asks the server whether recording is authorised (every 5 min while recording, every 10 min while not), takes one fix through the existing `locationAdapter`, keeps readings in a persistent buffer (`@atmp/location_buffer/v1/<account>/<workspace>`, at most 5000, overflow counted and shown, wiped on sign-out), uploads in batches (10 waiting or 5 min), uses the moving interval only after movement beyond max(50 m, accuracy), reports device problems once, and reports `BACKGROUND_UNAVAILABLE` when the app goes to the background. Screens: **My location tracking** (status, why not recording, phone state, buffered count, policy and schedule, disclosure with agree / withdraw, pause / resume, recorded history with stops, journeys, no-data items and visits, explaining a gap) and **Team locations** (status list in scope). The map, playback and reports are web only on mobile (LI-006).

## 7. Not adopted (PROPOSED, needs owner approval)

| Item | Why it would help | Current substitute |
|---|---|---|
| PostGIS (`geography`, GiST) | Spatial queries in SQL at scale | Doubles + bounding box in memory; BRIN and b-tree indexes |
| Time partitioning of `location_points` (monthly, `pg_partman` or native) | Cheap retention drops, smaller indexes | Batched deletes by id |
| MapLibre GL / vector tiles | Smooth vector maps, rotation, labels | `GeoMap` SVG + raster tiles |
| Routing provider (OSRM / Valhalla / commercial) | Road-snapped "estimated route" across gaps | Gaps shown as dashed "no data", never as a route |
| Native `AtmpLocation.startUpdates` + foreground service / iOS background mode | Real background tracking | Foreground only, `BACKGROUND_UNAVAILABLE` reported |
| Daily per-person rollup table | Fast reports over months | Computed on read (31-day dashboard, 92-day export), 20k readings per person per request |

## 8. Tests

- Backend unit `test/unit/location-intelligence-domain.spec.ts` (8): accuracy-circle containment for circles and polygons, schedules incl. time zones and overnight windows, timeline never filling gaps, flagged and low-accuracy readings excluded, live status.
- Backend Postgres e2e `test/e2e/location-intelligence-postgres.e2e-spec.ts` (9) on its own disposable database `task_management_location_intel_test`: platform → workspace gating; platform routes refuse normal users; no policy / no consent / outside schedule refusals with nothing stored; cross-workspace assignment ids refused; idempotent ingest, flags, live position not moved by a jump, batch limit; RBAC for live, history and export; manager scope (sees a report, not others), `ADMINS_ONLY`; history access audited; workspace isolation on live, history, ingest, export, self and place edit; geofence entry/exit once under a replayed batch, visit duration; CSV export within scope and audited, view-only manager refused; pause allowed / refused, gap review incl. self-review refusal and double review; consent withdrawal and module off stop ingest; erasure permission and audit.
- Web `tests/unit/location-intel-geo.test.ts` (6): projection, clustering, fit, tile URLs, no-interpolation playback, formatting.
- Mobile `tests/unit/location/tracking-engine.test.ts` (7): no capture outside authorisation, offline buffering and batch upload, settle-only removal, adaptive interval, one-time device status, background report, buffer merge and cap.

## 9. Verification record

See `.ai/PROGRESS.md` for the exact numbers of this run. Not verified: any real device (no native module; the native folders hold only specs), real background behaviour, real tile or geocoding providers, load with many tracked people, Redis multi-instance throttling of the live signal (in-memory per instance).

## 10. Google Maps integration (2026-12-05) — DEC-198–200, known issues §53

Keys live only in the platform **Google Maps** integration (Integrations → Google Maps Platform): server, browser, Android and iOS keys, encrypted, plus the enabled services. Location Intelligence never stores a second copy.

**Platform (Super Admin → Location Intelligence)**: base map `NONE` / `XYZ` / `GOOGLE_MAPS`. Google can be selected only when the integration is on with *Maps JavaScript* and a browser key. Optional cloud **Map ID** (styling, dark mode, advanced markers), daily caps for place searches and estimated routes, a status block for the integration and a connection test per service (Maps JS: key present, checked in the browser; Geocoding, Places and Routes: one real server call each). The XYZ tile URL stays as the fallback when Google cannot load. Usage shows calls and failures per Google API for 30 days.

**Workspace (Settings)**: *Use Google Maps in this workspace*, a kill switch that stops every Google call for the workspace (map, place search, addresses, routes) and falls back to the basic map. *Offer estimated road routes across gaps* is off by default.

**API**: `GET map-config` (member of an active workspace) returns the provider and, only when Google is the map, the browser key and Map ID. It never returns the server, Android or iOS keys (unit-tested). Places (`places/google/autocomplete`, `places/google/details`, Places API New with session tokens) and estimated routes (`people/:id/estimated-routes`, Routes API `computeRoutes`) are proxied with the server key, rate limited, counted in `location_provider_usage` and stopped at the daily cap. The Google place id is stored on the place (`workspace_locations.google_place_id`).

**Web**: `GeoMap` chooses the renderer. `GoogleMapRenderer` loads the Maps JavaScript API with the documented script tag (`loading=async`, callback) and no npm package. It draws people as advanced markers with a Map ID (classic symbol markers without one) with accuracy rings as Circles, uses our own grid clustering (the clusterer library is not approved), places as Circle and Polygon (the draft place is draggable and resizable in the editor), recorded paths as Polylines, "no data" connectors dashed, estimated routes dotted amber with the label "Estimated route, not recorded", and heat cells as Rectangles (Google's `HeatmapLayer` is deprecated). The colour scheme follows the app theme when a Map ID is set. If the script fails or Google refuses the key (`gm_authFailure`), the page switches to the SVG map and says why.

**Estimated routes**: only between the last reading before a gap and the first reading after it, at most 20 gaps per request, cached per gap (`location_estimated_routes`, removed by retention and erasure). They are drawn separately from recorded paths and never enter the timeline, distance, stops, reports, exports or playback.

**Google terms (Google Maps Platform)**

| Map in use | Address lookups (Google geocoding) | Google place search | Estimated routes |
|---|---|---|---|
| Google Maps | shown, "address from Google" | yes, with "Powered by Google" | yes, when the workspace turns it on |
| XYZ / none | shown as text with "address from Google" | not offered (server refuses) | not offered (server refuses) |

The Part 01 task location picker keeps its own non-Google canvas, so Google place search is not added there (see known issues).

**Mobile**: still no map (DEC-200). `react-native-maps` (Google provider on Android, Apple or Google on iOS) and a server-rendered Static Maps preview are written up in `NATIVE_CONFIG.md` as PROPOSED, with the build-time Android/iOS key setup.
