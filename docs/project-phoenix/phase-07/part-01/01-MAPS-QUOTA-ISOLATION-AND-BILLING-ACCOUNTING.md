# 01 — Maps Quota Isolation & Accounting (`PHX-011`)

**Finding**: `PHX-011` (**P2 Medium**, severity preserved)  
**Outcome**: **`VERIFIED_FIXED`** (`10/10` independent evidence components verified on PostgreSQL 16 + unit + regression)

---

## 1. Existing Architecture & Confirmed Defects Repaired in Part 7.1

Prior Phase 02 remediation introduced `LocationQuotaService` (`location_workspace_provider_usage` + `location_provider_usage`) and migration `20270125000000_phx011_workspace_map_allowance`, resolving the initial global-only quota key. Deep code & runtime inspection in Part 7.1 confirmed **three remaining accounting/pool defects**:

1. **Google Places Unpooled `kind` Bypass (`location-google.service.ts`, `location-quota.service.ts`)**: `LocationPlatformConfig` enforces a single Google Places daily limit (`googlePlacesDailyLimit`) and workspace weekly allowance (`googlePlacesWorkspaceWeeklyLimit`), yet `autocomplete()` reserved `'PLACES_AUTOCOMPLETE'` and `placeDetails()` reserved `'PLACE_DETAILS'` independently — letting a single workspace spend up to `2×` the configured Places limit across the two endpoints.
   - **Fix**: Added `sharedKinds` + `units` validation and deadlock-free `pg_advisory_xact_lock` (`lq:ws` → `lq:pf`) pool summation inside `LocationQuotaService.reserve()`, binding `PLACES_AUTOCOMPLETE` and `PLACE_DETAILS` to the same shared Places allowance while preserving granular per-`kind` usage rows.
2. **Estimated Routes Concurrent Cache-Miss Error & Geocoding Counter-Outage Conflation (`location-google.service.ts`, `location-geocoding.service.ts`, `HistoryView.tsx`)**:
   - Two parallel `estimatedRoutes()` calls racing on the same uncached segment could trigger a `P2002` failure on `locationEstimatedRoute.create` instead of reading the committed row. Fixed with `P2002` re-read fallback.
   - `LocationGeocodingService.reverse()` conflated counter-backend outages (`this.quota.reserve()` throwing) with provider HTTP failures (`PROVIDER_ERROR` + calling `this.quota.failed()`) and conflated workspace weekly exhaustion with `DAILY_LIMIT`. Fixed to return `QUOTA_UNAVAILABLE` (without polluting `failures` or calling external HTTP), `WORKSPACE_WEEKLY_LIMIT`, and `DAILY_LIMIT` distinctly, with clear UI copy in `HistoryView.tsx`.
3. **Platform Usage Per-Workspace Attribution (`location-platform.service.ts`)**: `LocationPlatformService.usage()` exposed only platform daily sums (`locationProviderUsage`) and `geocodingDailyLimit`. Added `workspaceUsage` (per-workspace weekly counters) and `limits` (all daily + workspace weekly configured limits) alongside all existing fields.

---

## 2. Operation & Measurement Inventory

| Operation | Method | Caller(s) | Billable Pool | Cache Behavior | Counter Identity | Reset Boundary |
|---|---|---|---|---|---|---|
| Browser Maps JS config | `LocationGoogleService.mapConfig` | `GET /location-intelligence/map-config` | Uncapped usage log (`MAP_LOAD`) | Client browser renders | `(ws, week)` & `(day)` log | `MAP_LOAD` audit count only |
| Google Places Autocomplete | `LocationGoogleService.autocomplete` | `GET .../places/google/autocomplete` | Shared `GOOGLE_MAPS` Places pool (`PLACES_AUTOCOMPLETE` + `PLACE_DETAILS`) | Uncached | `location_workspace_provider_usage` + `location_provider_usage` | Workspace: Monday 00:00 UTC; Platform: 00:00 UTC |
| Google Place Details | `LocationGoogleService.placeDetails` | `GET .../places/google/details` | Shared `GOOGLE_MAPS` Places pool | Uncached | Same pool | Monday 00:00 UTC / 00:00 UTC |
| Google Estimated Routes | `LocationGoogleService.estimatedRoutes` | `GET .../people/:userId/estimated-routes` | `ROUTES` | Cached per segment hash (`location_estimated_routes`, `0` cost on hit) | `location_workspace_provider_usage` + `location_provider_usage` | Monday 00:00 UTC / 00:00 UTC |
| Reverse Geocoding | `LocationGeocodingService.reverse` | `GET .../geocode` | `REVERSE_GEOCODE` | Cached per ~11 m grid cell (`location_geocode_cache`, `0` cost on hit) | `location_workspace_provider_usage` + `location_provider_usage` | Monday 00:00 UTC / 00:00 UTC |

> **No Real Google Calls Executed**: All backend tests replaced `fetch` / `providerFor` with deterministic fake adapters; zero real external Google API keys were used or billed.

---

## 3. Ten Verified `PHX-011` Evidence Components

1. **Workspace quota isolation (`wsA` vs `wsB`)** — verified (`phx011-location-quotas-privacy-postgres.e2e-spec.ts`, `phoenix-tenant-isolation-postgres.e2e-spec.ts`).
2. **Shared Google Places pool (`PLACES_AUTOCOMPLETE` + `PLACE_DETAILS`)** — verified on real PG16.
3. **Platform global protective daily ceiling + rollback of workspace count on `PLATFORM_LIMIT`** — verified.
4. **Multi-instance PG advisory-lock atomicity (`CT-Q01..10`)** — dual `LocationQuotaService` instances under parallel races verified exact caps.
5. **Daily UTC vs Monday 00:00 UTC weekly period rollover** — verified on DB.
6. **Zero-cost cache hits (`reverse`, `estimatedRoutes`) even after quota exhaustion** — verified.
7. **Failed provider calls stay counted (`failures++`) without duplicate retries** — verified.
8. **Counter backend outage fails closed (`GOOGLE_USAGE_UNAVAILABLE` / `QUOTA_UNAVAILABLE`) with zero external provider calls** — verified.
9. **Zero/default 25% allowance distinction (`workspaceAllowance(daily, 0) === 0`, `null => 25%`)** — verified (`phoenix-authz-policy.spec.ts` + PG16).
10. **Authorized workspace resolution & Super Admin `usage()` observability** — non-admins receive `403`; admin receives per-workspace weekly usage + limits.
