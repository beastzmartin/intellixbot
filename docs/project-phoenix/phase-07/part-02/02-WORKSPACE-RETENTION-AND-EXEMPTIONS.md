# Phase 07 Part 2 — 02 · Workspace Retention Policy and Exemptions

## Pure domain helper

[location-retention.domain.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/domain/location-retention.domain.ts) exports:

- `resolveWorkspaceRetentionPolicy`: the workspace config wins, capped by the platform ceiling. If the workspace has no config, it falls back to the finite platform ceiling. It never deletes immediately and never keeps data forever. Values that are `<= 0`, not integers or out of range fail closed (the workspace is skipped). An unresolved workspace or an active `legalHold` stops cleanup for that workspace.
- `computeRetentionCutoff`: an exact UTC cutoff. Cutoffs are bound in SQL as `${iso}::timestamp`, which removes the host-timezone drift.
- `clampRetentionBatchSize`, `LOCATION_RETENTION_DEFAULTS`.
- `OPEN_ATTENDANCE_REVIEW_STATUSES`, `OPEN_ATTENDANCE_WORKFORCE_REQUEST_STATUSES`.

## Exemptions enforced in SQL (`WHERE NOT EXISTS (...)`)

- Workspace legal hold (`WorkspaceDataRetentionSetting.legalHold`). It is re-read inside every batch transaction.
- `PENDING` `LocationGapReport` windows.
- Open `AttendanceVerificationReview` windows.
- Open `ATTENDANCE_*` `HrmsWorkforceRequest` windows.

## Legal-hold serialization

- Each cleanup batch takes `pg_advisory_xact_lock_shared(hashtext('li:legalhold'), hashtext(workspaceId))`.
- `DataRetentionService.setLegalHold()` ([data-retention.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/data-retention/data-retention.service.ts)) and `LocationAdminService.updateConfig()` ([location-admin.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/location-intelligence/services/location-admin.service.ts)) take the exclusive `pg_advisory_xact_lock` on the same key. A hold or policy change therefore cannot interleave with an in-flight batch.

## Adjacent purge paths

- [task-location.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/tasks/location/task-location.service.ts) `purgeExpired`: skips workspaces under legal hold, excludes `EXCEPTION_REQUESTED`, and runs in bounded 1,000-row batches.
- [attendance.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts) `purgeExpiredLocationData`: throws `409 LEGAL_HOLD_ACTIVE` under legal hold and excludes records with an open review or an open `ATTENDANCE_*` request.

## Unresolved or invalid workspaces

If a `workspaceId` has no `workspaces` row, it is skipped with zero deletions (`unresolvedWorkspaces++`). A corrupt policy is skipped (`invalidPolicyWorkspaces++`).
