# Phase 07 Part 2 — 03 · Bounded Cleanup, Concurrency and Recovery

Source: [location-retention.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-retention.service.ts)

## Discovery from stored location facts

`discoverCandidateWorkspaces()`:
- Runs a PostgreSQL loose index scan (`WITH RECURSIVE`) over `location_points_workspace_id_recorded_at_idx`, paged with `LIMIT 2000`. It never loads points into memory.
- Adds indexed `DISTINCT workspace_id` scans across `location_workspace_config`, `location_tracker_states`, `location_place_visits`, `location_geofence_events`, `location_estimated_routes`, `location_attendance_stamps`, `attendance_punch_events` and `field_client_visits`.
- Deduplicates the results, so each workspace is processed and counted once.

## Bounded batches

- Each batch is one `$transaction`. It re-reads `legal_hold`, `location_workspace_config` and `location_platform_config`, selects rows with `ORDER BY recorded_at ASC, id ASC LIMIT $limit FOR UPDATE OF ... SKIP LOCKED`, and then runs `DELETE/UPDATE ... RETURNING`.
- Batches cover points, visits, events, routes, stamps, punches, `field_client_visits`, closing stale `OPEN` visits, the geocode cache and workspace usage, plus `clearStaleTrackerStatesInTx`.
- Run-level limits: `maxTotalBatches`, `maxBatchesPerWorkspace`, `shouldStop`, and an `onBatchCommitted` callback.

## Multi-worker safety and restart

- A durable lease in `system_settings` (`'location.retention.lease'`) is managed by `acquireWorkerLease` / `releaseWorkerLease` / `scheduledSweep`. It replaces the process-local boolean.
- `SKIP LOCKED` row claims mean two workers never delete or count the same row.
- Progress is implicit: every committed batch is final. After an interruption, the next run starts again from the oldest remaining expired row, so no eligible row is lost and nothing is counted twice.

## Privacy-safe diagnostics

Logs and sweep results contain only counts and workspace identifiers, never coordinates or addresses. The admin UI ([location-intelligence.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/admin/pages/location-intelligence.tsx)) shows `visitsDeleted`, `stampsPurged`, `legalHoldSkippedWorkspaces` and `unresolvedWorkspaces` for the last sweep.

## Database performance (PG16, 10,000 synthetic points, `EXPLAIN (ANALYZE, BUFFERS)`)

| Plan | Shape | Time |
|---|---|---|
| Discovery | `Index Only Scan` | 0.730 ms |
| Batch selection | `Index Scan` + `Incremental Sort` (28 kB) + `Anti Join` index scans + `LockRows` | 1.576 ms |
| Delete | 2,494 rows across 3 transactions of 1,000 rows | [8, 7, 4] ms |

No schema migration was needed: the existing indexes support every query.
