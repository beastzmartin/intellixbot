# 02 — Location Consent, Policy Schedules, Geofencing & Attendance Integration

**Scope**: Location Intelligence policy/consent (`LocationAccessService`, `TrackingPolicyService`, `LocationIngestService`, `GeofenceService`, `LocationOperationsService`), Attendance geofence evaluation (`AttendanceChannelsService`), and Field-Task location evidence regression (`PHX-021`).

---

## 1. Confirmed Defects Found & Repaired

1. **Attendance Unassigned-Geofence Bypass (`AttendanceChannelsService.evaluateCoordinates`)**:
   - **Defect**: When a workspace configured active geofenced places restricted to specific employees or departments (`assignedEmployeeIds` / `assignedDepartmentIds`) and `placesRaw` filtered out all active places for an unassigned `ON_SITE` worker (`allowedIds` empty), `evaluateCoordinates` returned `insidePlace: null, containment: 'NO_GEOFENCES'` instead of `insidePlace: false, containment: 'OUTSIDE'` (`NO_PERMITTED_GEOFENCES`), letting an unassigned worker bypass `geofenceEnforcement: 'BLOCK'`!
   - **Fix**: Distinguished `activePlacesAll.length > 0 && placesRaw.length === 0` (`hasUnpermittedWorkspaceGeofences`) so employees outside all assigned active geofences fail closed as `OUTSIDE` / `GEOFENCE_OUTSIDE_BLOCKED`.
2. **Attendance Stamp / Disclosure Version Desync (`LocationOperationsService.attendanceWithLocation`)**:
   - **Defect**: `attendanceWithLocation` checked only `consentRow?.status !== 'GRANTED'` (ignoring bumped `disclosureVersion`), evaluated candidate places without filtering `status === 'ACTIVE'`, `effectiveFrom..effectiveTo`, or `assignedEmployeeIds`/`assignedDepartmentIds`, and did not honor temporary authorizations via `AttendanceChannelsService`.
   - **Fix**: Enforced `consentVersionOk` against `LocationWorkspaceConfig.disclosureVersion`, filtered places by active status / effective dates / employee+department scope, and incorporated optional `AttendanceChannelsService.evaluateCoordinates` evaluation while preserving coordinate redaction (`storeRawCoordinates: false` → `COORDINATES_REDACTED`).
3. **Concurrent Geofence Double `OPEN` Visit Race (`LocationIngestService` + `GeofenceService`)**:
   - **Defect**: Simultaneous `/me/points` requests for the same `(workspaceId, userId)` evaluated `openVisits` and `LocationTrackerState` outside a per-user lock, risking duplicate `OPEN` `LocationPlaceVisit` rows and duplicate `ENTRY` notifications.
   - **Fix**: Wrapped batch persistence, tracker state update, and `GeofenceService.processInTx(tx, ...)` inside a PostgreSQL transaction under `pg_advisory_xact_lock(hashtext('li:ingest'), hashtext(workspaceId + ':' + userId))`, dispatching outbox/notification side effects post-commit (`flushSideEffects`).
4. **`ATTENDANCE` Policy Mid-Day Multi-Session Gap & Deterministic Clock Fix (`TrackingPolicyService.authorisedIntervals`)**:
   - **Defect**: `ATTENDANCE` schedule used `[record.checkInAt, record.checkOutAt]` rather than individual non-`BREAK` work `sessions`, which would accept off-duty points recorded while checked out between multi-session check-ins; also clamped open intervals against wall-clock `Date.now()` instead of `Math.max(Date.now(), to.getTime())`.
   - **Fix**: Used non-`BREAK` `AttendanceSession` windows `[startedAt, endedAt ?? cap]` whenever sessions exist (falling back to `[checkInAt, checkOutAt ?? cap]` only when absent) and anchored `now` to `Math.max(Date.now(), to.getTime())`.

---

## 2. Preserved Cross-Phase Guarantees

- **Phase 04 (`PHX-021`)**: Task location configuration protection (`TaskLocationService`, `TasksService`), start/completion gates, and cycle-bound proof verification verified via `task-location-postgres.e2e-spec.ts` (`10/10`) and `completion-engine-2-postgres.e2e-spec.ts` (`11/11`).
- **Phase 05 Attendance & Precision (`PHX-028`)**: `AttendanceService.runWithEmployeeLock` serialization, overnight shifts (`22:00 → 06:00`), Decimal precision, and REMOTE tracking opt-out preserved (`attendance-v3-part01`, `attendance-v3-part09`, `attendance-offline-part04`, `attendance-hrms-security`).
- **Part 7.2 Read-Only Boundary**: `LocationRetentionService` (`location-retention.service.ts:69`) inspected read-only and intentionally left unmodified for Part 7.2.
