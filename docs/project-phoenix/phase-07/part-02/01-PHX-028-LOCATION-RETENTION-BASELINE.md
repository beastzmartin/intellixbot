# Phase 07 Part 2 — 01 · PHX-028 Location Retention Baseline

- Finding: `PHX-028` · P2 (canonical ID and severity preserved)
- Branch: `fix/bugs-and-misc-improvements` @ `2401b668e0d5ab87bdb42fe768022da41224a278` + uncommitted Phase 02–07 working tree
- Scope: Component B (location retention). Component A (Decimal precision) was fixed in Phase 05 Parts 03–04 and re-verified here (see report 04).

## Inspected sources

`LocationRetentionService`, `DataRetentionService`, `TaskLocationService`, `LocationAdminService`, `LocationInsightsService`, `LocationOperationsService`, `LocationIngestService`, `LocationAccessService`, `LocationIntelController`, `LocationPlatformService`, `AttendanceService`, `AttendanceVerificationService`, `AttendanceGovernanceService`, `schema.prisma`, `docs/operations/DATA_RETENTION.md`, `docs/product/LOCATION_INTELLIGENCE_REPORT.md`, Phase 05 Part 03 reports, Phase 07 Part 1 reports.

## Baseline reproduction (PostgreSQL 16, synthetic data)

Workspace `wsC` held 1,500 expired `location_points` and expired `location_place_visits`, with no `LocationWorkspaceConfig` and no `LocationTrackerState`. The original sweep never found it: `wsC_missed_by_current_discovery: true`.

## Confirmed root causes

1. **Tracker/config-only discovery.** `sweep()` found workspaces only through `LocationWorkspaceConfig` and `LocationTrackerState`. It missed workspaces whose history outlived their trackers or config. This affected `location_points`, `location_place_visits`, `location_geofence_events`, `location_estimated_routes`, `location_attendance_stamps`, `attendance_punch_events` and `field_client_visits`.
2. **Exemptions ignored.** The sweep did not check `WorkspaceDataRetentionSetting.legalHold`, open `AttendanceVerificationReview` (`PENDING` / `MORE_EVIDENCE_REQUESTED` / `APPEALED`), open `ATTENDANCE_*` `HrmsWorkforceRequest`, or pending `LocationGapReport`.
3. **Unbounded deletes.** `deleteMany` ran without limits on visits, events and routes.
4. **No multi-instance coordination.** A process-local `running` boolean was the only guard, with no durable worker lease.
5. **Timezone drift.** Passing JS `Date` parameters into `$queryRaw` against `TIMESTAMP(3)` columns shifted cutoffs on non-UTC hosts (by 5h30m at `+05:30`).
6. **Adjacent purges.** `TaskLocationService.purgeExpired()` and `AttendanceService.purgeExpiredLocationData()` had no legal-hold check and no protection for open reviews or exceptions.

## Relationship map

| Record type | Workspace ownership | Time field | Policy | Protected by | Deletion eligibility |
|---|---|---|---|---|---|
| `location_points` | `workspace_id` | `recorded_at` | workspace raw-point retention (capped by platform ceiling) | legal hold, pending gap report, open attendance review/request | expired + not exempt |
| `location_place_visits` / geofence events / estimated routes | `workspace_id` | event time | workspace retention | legal hold | expired + not exempt (bounded) |
| `location_attendance_stamps` / `attendance_punch_events` / `field_client_visits` | `workspace_id` | event time | workspace retention | legal hold, open attendance review / `ATTENDANCE_*` request | location fields expired + not exempt |
| `LocationTrackerState` | `workspace_id` | last update | stale-state clearing | — | stale only |
| Attendance records, payroll, payslips, ledgers, task completion evidence | — | — | not owned by this service | — | **never deleted** |
