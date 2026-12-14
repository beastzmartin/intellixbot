# 09 — Location Intelligence and Field Workforce

> **Audit Scope**: Live location tracking, background tracking, consent & policy enforcement, retention/purging, geofencing, saved places & field tasks, GPS quota management, map usage, offline location caching, and React Native native Android/iOS readiness.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-011`, `PHX-028` (Retention edge case), `PHX-036`.

---

## 1. Module Coverage & Architectural Assessment

Location Intelligence spans `backend/src/modules/location-intelligence/` (including `tracking-policy.service.ts`, `location-retention.service.ts`, `location-google.service.ts`), field-task geofence controls (`tasks.service.ts`), Web map panels, and Mobile native/offline modules (`AtmpLocationService.kt`, `AtmpPlatformModules.swift`, `withAtmpNative.js`, `AndroidManifest.xml`, `locationOfflineService.ts`).

Verified strengths in source:
- **Consent & Policy Guard (`tracking-policy.service.ts:1-268`)**: Evaluates workspace tracking enablement, working-hour/duty constraints, and employee tracking consent before storing or authorizing active location streams.
- **Android Native Background Service Scaffolding (`withAtmpNative.js`, `AndroidManifest.xml`, `AtmpLocationService.kt:1-100`)**: Properly declares Android foreground/background location permissions and includes a dedicated `AtmpLocationService.kt` foreground service implementation in native Android source.

Critical limitations and confirmed issues:
1. **Cross-Tenant Google Maps Quota Exhaustion (`PHX-011`, P2)** — a global unpartitioned quota counter lets one noisy workspace exhaust geocoding/maps quota for every company on the platform.
2. **Orphaned `LocationPoint` Retention Blind Spot (`PHX-028`, P2)** — retention cleanup queries `LocationTrackerState` workspaces, potentially leaving historical `LocationPoint` rows unpurged if tracker-state rows were removed or orphaned.
3. **Unverified Native Background Tracking on Real Devices (`PHX-036`, P1)** — iOS/Android physical device builds, Play Store / App Store background-location permission justification flows, battery-optimization exemptions, and offline replay accuracy remain completely **unverified on real hardware**.
4. **Field-Task Location Verification Bypass (`PHX-021`, P0)** — assignees can turn off `requiresLocationVerification` directly via `updateTask` (`tasks.service.ts:3620-3669`), bypassing field geofence checks before closing tasks.

---

## 2. Detailed Findings

### PHX-011 — Global cross-tenant Google Maps API quota counter causes noisy-neighbor DoS
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Location Intelligence (`location-google.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/location-intelligence/services/location-google.service.ts`
- **Exact line numbers**: `157-163`
- **Relevant function or component**: `LocationGoogleService` rate/quota check
- **Root cause**: The external Google Places/Geocoding/Routes daily/interval quota key is global across the platform rather than segmented per `workspaceId` (with an additional upstream circuit breaker/cap).
- **Current behavior**: A single tenant running bulk imports, scripted map lookups, or buggy mobile loops consumes the shared platform Google API quota budget, causing Google lookups to fail for all unrelated customer organizations.
- **Expected behavior**: Enforce per-workspace fair-share quotas (`location:google:${workspaceId}:...`) tied to plan tier alongside an overall platform protective cap.
- **Affected roles**: All tenants using saved places, reverse geocoding, or route calculation.
- **Required conditions**: One organization hits high Google API request volume.
- **Business impact**: Platform-wide map/geocoding outage triggered by one customer, plus risk of unexpected Google Cloud API billing spikes if global ceiling is raised without per-tenant caps.
- **Security impact**: Cross-tenant resource exhaustion / noisy-neighbor Denial of Service.
- **Founder explanation**: All customer companies share one single Google Maps usage counter. If one busy company triggers lots of address lookups, maps and address features stop working for every other company.
- **Safe local verification procedure**: Call Google location lookup endpoints in Tenant A up to the configured threshold, then issue a lookup in Tenant B in local tests.
- **Recommended fix**: Key quota buckets by `workspaceId` (enforcing tier limits) while keeping a separate protective platform-wide alert threshold.
- **Regression tests required**: Unit/integration test verifying Tenant A hitting its Google quota does not reject Tenant B requests.
- **Dependencies**: Aligns with billing/usage limits.
- **Previously reported**: Yes (Location Intelligence Audit).
- **Current verification status**: `NOT FIXED`.

---

### PHX-028 (Location Scope) — Retention purge discovers tenants via `LocationTrackerState`, missing orphaned workspace `LocationPoint` rows
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Location Intelligence (`location-retention.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/location-intelligence/services/location-retention.service.ts`
- **Exact line numbers**: `69` (and discovery routine `1-100`)
- **Relevant function or component**: `LocationRetentionService` scheduled purge routine
- **Root cause**: Workspace candidate selection queries `LocationTrackerState` records instead of distinct workspaces configured with location settings or containing aged `LocationPoint` records.
- **Current behavior**: If a workspace disables tracking and clears/removes `LocationTrackerState` rows (or never initializes state rows after manual import/legacy migration), historical GPS trails in `LocationPoint` are never purged by the retention job.
- **Expected behavior**: Discover target retention partitions across all workspaces holding `LocationPoint` records older than workspace retention policy (or global default max retention window), cleaning orphans systematically in batches.
- **Affected roles**: Offboarded employees, tenants relying on automated privacy retention guarantees.
- **Required conditions**: Historical `LocationPoint` rows exist for a workspace lacking `LocationTrackerState` rows.
- **Business impact**: Unintended indefinite retention of sensitive employee GPS history violating privacy commitments and bloating storage tables.
- **Security impact**: Privacy/compliance data retention failure.
- **Founder explanation**: The nightly job that automatically deletes old GPS coordinates checks only active tracker records, so old location history for disabled or former trackers can stay saved forever.
- **Safe local verification procedure**: Seed aged `LocationPoint` rows without corresponding `LocationTrackerState` rows for a synthetic workspace; execute retention batch and verify remaining row count.
- **Recommended fix**: Query distinct `workspaceId`s from `Workspace` / workspace location policy (or bounded cursor over aged `LocationPoint` partitions) rather than solely `LocationTrackerState`.
- **Regression tests required**: Integration test verifying expired `LocationPoint` cleanup when `LocationTrackerState` is absent.
- **Dependencies**: Ensure composite index on `LocationPoint(workspaceId, recordedAt)` (`PHX-033`) so batch deletes remain performant.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### Linked Native & Field-Task Findings
- **PHX-021 (P0)**: Field-task GPS verification (`requiresLocationVerification`) can be turned off directly by the field assignee via `TasksService.updateTask` (`tasks.service.ts:3620-3669`).
- **PHX-036 (P1)**: Mobile offline & background GPS (`AtmpLocationService.kt`, `AtmpPlatformModules.swift`, `locationOfflineService.ts`) compiles/parses statically (`swiftc -parse` pass, `node -c` pass), but **has zero native Android/iOS build or field device test verification** for OS-level background killing, iOS Significant Location / Always-permission prompts, and offline queue reconciliation.

---

## 3. Verification Status Summary
- `tracking-policy.service.ts` and `location-google.service.ts` inspected completely; `location-retention.service.ts` lines `1-100` inspected; native Kotlin/Swift plugins inspected.
- Mobile Jest unit tests (`task-location.test.ts`, `tracking-engine.test.ts`) pass inside mocked JS Jest runtime; physical native background tracking status remains **Unverified on device**.
