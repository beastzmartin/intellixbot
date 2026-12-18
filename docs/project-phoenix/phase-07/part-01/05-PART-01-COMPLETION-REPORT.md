# 05 — Project Phoenix Phase 07 Part 1 Completion Report (`PHX-011`, `PHX-021`, `PHX-036`)

**Date**: 2026-12-16  
**Branch**: `fix/bugs-and-misc-improvements` (`2401b668e0d5ab87bdb42fe768022da41224a278` + preserved uncommitted Phase 02–06 & Groq Parts 01–03 working tree)  
**Scope**: Master Execution Prompt 07 — Part 1 of 2 (`PHX-011` P2 primary finding + `PHX-021` location evidence regression + `PHX-036` mobile location/consent/background/offline capabilities + Phase 05 attendance/geofence integration). **Part 7.2 (`PHX-028` Facet 2 location history cleanup) intentionally excluded.**

---

## 1. Files Modified & Created

| Area | File | Summary of Change |
|---|---|---|
| Maps Quotas | [`location-quota.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-quota.service.ts) | Added `sharedKinds` pool summation, `units` validation, negative allowance clamp, and deadlock-free `lq:ws` → `lq:pf` advisory locks inside `$transaction` |
| Google Proxy | [`location-google.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-google.service.ts) | Pooled `PLACES_AUTOCOMPLETE` & `PLACE_DETAILS` under shared Places quota (`PLACES_POOL_KINDS`); added `P2002` recovery on concurrent `estimatedRoutes` cache misses |
| Geocoding | [`location-geocoding.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-geocoding.service.ts) | Separated `QUOTA_UNAVAILABLE` (fail closed without `quota.failed()` inflation), `WORKSPACE_WEEKLY_LIMIT`, `DAILY_LIMIT`, and `PROVIDER_ERROR` |
| Platform Usage | [`location-platform.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-platform.service.ts) | Added `workspaceUsage` (weekly per-workspace attribution) and `limits` to `usage()` |
| Policy & Geofence | [`tracking-policy.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/tracking-policy.service.ts), [`geofence.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/geofence.service.ts), [`location-ingest.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-ingest.service.ts) | Enforced non-`BREAK` multi-session `ATTENDANCE` intervals + `Math.max(now, to)`; serialized ingest + state + `GeofenceService.processInTx` under per-(ws, user) advisory lock with post-commit side effects |
| Attendance Sync | [`location-operations.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-operations.service.ts), [`attendance-channels.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-channels.service.ts) | Enforced `disclosureVersion` + active/assigned place scope in `attendanceWithLocation` and fixed unassigned-geofence bypass (`OUTSIDE` / `NO_PERMITTED_GEOFENCES`) when active restricted workspace geofences exist |
| Web / Mobile | [`HistoryView.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/location-intel/HistoryView.tsx), [`trackingEngine.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/location-intel/trackingEngine.ts), [`useLocationTracking.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/location-intel/useLocationTracking.ts), [`AtmpLocationModule.kt`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpLocationModule.kt) | Geocoding limit/outage messages; background decision refresh stop guard + immediate `flush()` native stop + `stillCurrent` check; safe `stopService` on Android |
| Tests | [`phx011-location-quotas-privacy-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/phx011-location-quotas-privacy-postgres.e2e-spec.ts), [`tracking-engine.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/location/tracking-engine.test.ts) | New PG16 end-to-end & dual-instance concurrency suite (`9/9`) and mocked-bridge background revocation tests |

---

## 2. Section 65 Acceptance Criteria Status

| ID | Guarantee | Status | Evidence |
|---|---|---|---|
| `PHX-011` | Isolated workspace Maps allowances + shared Places pool + atomic concurrency + fail-closed counter outage + global ceiling + cache/failure/rollover rules | **`VERIFIED_FIXED`** (`10/10`) | `phx011-location-quotas-privacy-postgres` `9/9`, `phoenix-tenant-isolation` `4/4 PHX-011`, `location-intelligence-google.spec.ts` |
| `PHX-021` | Field-task mandatory location verification protected against bypasses & cycles | **`VERIFIED_FIXED`** (Regression PASS) | `task-location-postgres` `10/10`, `completion-engine-2-postgres` `11/11`, `task-location-policy.spec.ts` |
| `PHX-036` | Consent/disclosure gating, background stop guards, offline replay, native syntax, honest capability errors | **`PARTIALLY_FIXED`** (Unit/Mocked + PG16 PASS; Hardware **BLOCKED**) | `tracking-engine.test.ts`, `native-platform-readiness.test.ts`, `phx036-offline-sync.test.ts`; Android APK / iOS IPA / physical devices / Push remain **BLOCKED** |
| `PHX-028` | Precision facet preserved; LocationRetention orphan purge strictly deferred to Part 7.2 | **`PARTIALLY_FIXED`** (Part 7.2 **OPEN**) | `LocationRetentionService` (`location-retention.service.ts:69`) inspected read-only and untouched |

---

## 3. Section 69 Summary & Remaining Blockers

- **Implemented Changes**: Shared Google Places pool enforcement, deadlock-free multi-instance quota transactions, geocoding outage/limit distinction, per-workspace platform usage observability, per-user ingest/geofence advisory locks, multi-session `ATTENDANCE` tracking interval accuracy, disclosure version & place-scope alignment on attendance stamps + unassigned-geofence bypass closure, mobile background decision-refresh & flush stop guards, workspace-switch guard, Android `stopService` fix, plus PG16 E2E and mobile unit coverage.
- **Database Changes**: None (`prisma validate` passes cleanly; `20270125000000_phx011_workspace_map_allowance` already present in repo and test DB; no new migration created).
- **Verified Checks**: Backend `nest build` (`0` errors), `7/7` backend unit suites (`89/89`), `10/10` backend PG16 E2E suites (`phx011-location-quotas-privacy-postgres` `9/9`, `location-intelligence-postgres` `10/10`, `phoenix-tenant-isolation-postgres` `4/4 PHX-011`, `task-location-postgres` `10/10`, `completion-engine-2-postgres` `11/11`, `attendance-v3-part09` `6/6`, `attendance-v3-part01` `3/3`, `attendance-offline-part04` `5/5`, `attendance-hrms-security` `21/21`, `payroll-payslip-identity-part01` `4/4`), Mobile `typecheck` (`0` errors), `10/10` Mobile location/native/attendance Jest suites (`81/81`), `swiftc -parse` & `node -c withAtmpNative.js` (`exit 0`), Web `npm test` (`77/77`, `351/351`), Web `tsc --noEmit` (`0` errors in `src/`/`tests/`, `8` pre-existing external `PHX-037`).
- **Remaining Risks / Blockers**:
  1. **Physical Device & Native Binary Verification (`PHX-036`)**: Blocked by missing Android SDK/ADB/Kotlin toolchain, Xcode `.xcodeproj`/CocoaPods, and physical Android/iOS hardware (plus Push FCM/APNs unresolved).
  2. **Shared Google Map Loads (`MAP_LOAD`) & Admin Rate Limits**: Browser JS `mapConfig()` counts calls without quota cap by approved Phase 02 policy (`04-ADDITIONAL-SECURITY-FINDINGS.md`); per-plan custom subscription Maps overrides do not exist in schema.
  3. **Production Deployment Pending**: `20270125000000` (and other Phase 04–06 uncommitted migrations) remain unpushed/undeployed.

---

## 4. Section 70 Handoff Brief for Part 7.2 (`PHX-028` Facet 2)

- **Exact Next Target**: `PHX-028` Facet 2 — `LocationRetentionService.sweep()` (`backend/src/modules/location-intelligence/services/location-retention.service.ts:69`) currently discovers candidate workspaces via `locationTrackerState.findMany({ distinct: ['workspaceId'] })` and `locationWorkspaceConfig`, missing orphaned historical `location_points`, `location_place_visits`, `location_geofence_events`, `location_estimated_routes`, `location_attendance_stamps`, `attendance_punch_events`, and `field_client_visits` when tracker-state/config rows were removed or absent.
- **Part 7.2 Must Also Inspect**:
  - Bounded batched discovery of distinct `workspaceId`s holding expired rows across `location_points` / location tables without long full-table locks.
  - Coordination with `TaskLocationService.purgeExpired()` and attendance location retention (`attendance-governance.service.ts`) so retention ceilings cannot leave silent orphan GPS trails or delete finalized non-coordinate attendance/payroll audit records.
  - Query index suitability for batched purges (`@@index([workspaceId, recordedAt])` already exists on `location_points`).
- **Preserve All Part 7.1 Guarantees**: Keep `LocationQuotaService` shared pool + advisory locks, `AttendanceChannelsService` unassigned-geofence containment block, `LocationIngestService` per-user advisory locks, and mobile background stop guards intact.
