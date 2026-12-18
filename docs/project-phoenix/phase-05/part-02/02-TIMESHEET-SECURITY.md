# Phase 05 · Part 02 — 02: Timesheet Security, Scope Intersection & Approved Record Immutability (`PHX-009`)

**Date:** 2026-12-15  
**Finding Reference:** **PHX-009 · P1** (*A task's reader must see only the time entries permitted by their time-tracking scope, and approved time entries must retain their recorded minutes.*)  
**Disposition:** **VERIFIED FIXED (Backend, Cross-Module Consumers, PG16 Race Tests & Minimal Client Guards)**

---

## 1. Root Cause Summary (`PHX-009`)

1. **Direct lookup & secondary aggregator blind spots**:
   - While `TasksService` / `TimeTrackingService.listTaskTimeEntries` filtered by `readableTaskWhere`, a shared readable task still risked exposing peer time entries when secondary aggregators (`AnalyticsService.getPersonalAnalytics`, `ProjectsService.{getProjectOverview, getProjectWorkload, getProjectReports}`, `WorkloadService.getWorkloadOverview`, `DashboardStatisticsService`, `ApprovalQueryService.details`) summed or returned `TimeEntry` rows without consistently applying `deletedAt: null`, `approvalStatus: { not: 'REJECTED' }`, **and** intersecting task read scope with `TIME_TRACKING_READ` user visibility (`OWN`, `TEAM`, `DEPARTMENT`, `ALL`).
   - Direct time-entry lookup lacked an explicit `GET /time-tracking/time-entries/:entryId` (`TimeTrackingService.getTimeEntry`) scope-intersected endpoint cleanly separated from raw task reads.
2. **Edit/Delete-vs-Approval Transaction Race**:
   - Checking `entry.approvalStatus === 'APPROVED' && entry.approvedAt` prior to database write without holding a row lock allowed two overlapping connections (`Transaction A: edit 120m -> 180m` and `Transaction B: approve 120m`) to race such that an approved entry could end up mutated without corresponding approval history.
   - `TimeTrackingService.updateTimeEntry`, `deleteTimeEntry`, and `decideTimeEntryApproval` also lacked a shared row-level locking helper and `lockActorAuthority` mid-session revocation check.
3. **Client UI alignment**:
   - `mobile-frontend` `TimeEntrySchema` omitted `approvedAt`/`approvedById`, allowing delete UI affordances to depend solely on status without distinguishing auto-logged vs reviewer-approved entries (`approvedAt != null`), and neither Web (`TaskDetailDrawer.tsx`) nor Mobile (`TimeTrackingSection.tsx`) automatically refreshed task time entries on concurrent lock/conflict errors.

---

## 2. Timesheet Visibility & Permission Intersection Policy

Implemented cleanly without circular module coupling via shared helper [`time-visibility.helper.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/time-tracking/helpers/time-visibility.helper.ts):

```ts
export async function resolveVisibleTimeUserIds(
  prisma: PrismaService,
  authz: Pick<AuthorizationService, 'getEffectiveScope'>,
  actorId: string,
  workspaceId: string,
  devStore?: DevFallbackStore,
): Promise<Set<string> | null>
```

Every time-entry read and aggregate intersects **two independent authorization checks**:
1. **Task & Project Confidentiality**: Active workspace membership + `assertTaskReadable` / `readableTaskWhere` (blocks `PRIVATE`/`RESTRICTED` projects, inherited hidden parent-task trees, and foreign workspaces even for `ALL` time scope actors lacking project membership/access).
2. **Time-Tracking Scope (`TIME_TRACKING_READ`)**:
   - `OWN` / `NO_ACCESS` -> actor's own entries only (`new Set([actorId])`)
   - `TEAM` -> direct reports resolved via `resolveVisibleEmployeeUserIds(..., PermissionScope.TEAM)` union `{ actorId }`
   - `DEPARTMENT` -> department members via `resolveVisibleEmployeeUserIds(..., PermissionScope.DEPARTMENT)` union `{ actorId }`
   - `ALL` -> unrestricted by employee hierarchy (`null`), still bounded by task/project readability!

### Consumer Coverage Enforced

| Consumer / Endpoint | Enforcement Applied |
|---|---|
| `TimeTrackingService.listTaskTimeEntries` | `TIME_TRACKING_READ` + `assertTaskReadable` + `resolveVisibleTimeUserIds` + `deletedAt: null` |
| `TimeTrackingController.getTimeEntry` / `TimeTrackingService.getTimeEntry` (`GET /time-tracking/time-entries/:entryId`) | `TIME_TRACKING_READ` + `assertTaskReadable` + `assertTimeEntryAuthorVisible` + `deletedAt: null` |
| `AnalyticsService.getPersonalAnalytics` | Intersects `readableTaskWhere` + `resolveVisibleTimeUserIds` + `deletedAt: null` + `approvalStatus: { not: 'REJECTED' }` |
| `ProjectsService.{getProjectOverview, getProjectWorkload, getProjectReports}` | Intersects accessible project task boundary + `resolveVisibleTimeUserIds` + `deletedAt: null` + `approvalStatus: { not: 'REJECTED' }` (`actualWorkingHours`) |
| `WorkloadService.getWorkloadOverview` | Intersects readable tasks + `resolveVisibleTimeUserIds` + `deletedAt: null` + `approvalStatus: { not: 'REJECTED' }` |
| `DashboardStatisticsService` (task/user time widgets & totals) | Intersects `readableTaskWhere` + `resolveVisibleTimeUserIds` + `deletedAt: null` + `approvalStatus: { not: 'REJECTED' }` |
| `ApprovalQueryService.details` | Enforces time-tracking visibility on embedded time-entry summary/detail reads |

---

## 3. Approved Record Immutability & Race Serialization

1. **Pessimistic Row Locking (`runWithTimeEntryLock`)**:
   - `TimeTrackingService.updateTimeEntry`, `deleteTimeEntry`, and `decideTimeEntryApproval` all acquire `SELECT id FROM time_entries WHERE id = $1 FOR UPDATE` inside `prisma.$transaction` via `runWithTimeEntryLock`.
2. **Conditional Mutation Predicates (`NOT_APPROVED_BY_REVIEWER`)**:
   - Reviewer-approved entries (`approvalStatus === 'APPROVED' && approvedAt != null`) are immutable against ordinary edits and deletions:
     - In-lock `assertNotApprovedByReviewer(entry, ...)` throws `409 TIME_ENTRY_LOCKED`.
     - Underlying `txDb.timeEntry.updateMany` repeats `...NOT_APPROVED_BY_REVIEWER` (`approvedAt: null` when `APPROVED`, plus `deletedAt: null`), returning `409 TIME_ENTRY_LOCKED` if `written.count === 0`.
   - Self-logged / auto-stopped entries that never required review (`approvalStatus === 'APPROVED', approvedAt === null`) remain editable by the author as established (`phoenix-authz-policy.spec.ts`), whereas edits under `requireApprovalForManualEdits: true` transition cleanly to `PENDING_APPROVAL` and clear any prior decision metadata while appending to `revisionHistory`.
3. **Approval Concurrency & Authority Revocation (`CT-04`, `CT-05`, `CT-06`)**:
   - `decideTimeEntryApproval` locks actor membership inside the transaction (`authz.lockActorAuthority(txClient, userId, { workspaceId })`), re-checks `TIME_TRACKING_APPROVE` / `TIME_TRACKING_MANAGE`, asserts `assertTaskReadable` + `assertTimeEntryAuthorVisible`, enforces maker-checker self-approval rules, appends decision provenance (`action`, `decidedById`, `decidedAt`, `approvedDurationSeconds`, `comment`) to `revisionHistory`, and performs a conditional update against `approvalStatus: 'PENDING_APPROVAL'` (`409 TIME_ENTRY_NOT_PENDING` if already claimed).
   - Valid `endedAt > startedAt` timestamp ordering (`400 INVALID_TIME_RANGE`) and finite non-negative `durationSeconds` are validated on updates.
   - `this.audit?.logEvent?.(...)` safely handles isolated unit mocks while persisting full audit trails in NestJS runtime.
4. **Client UI Alignment**:
   - [`mobile-frontend/src/features/tasks/api/schemas.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/tasks/api/schemas.ts) & [`TimeTrackingSection.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/tasks/time/TimeTrackingSection.tsx): Added `approvedAt` & `approvedById` to `TimeEntrySchema`, disabled/hid delete for reviewer-approved entries (`approvalStatus === 'APPROVED' && approvedAt != null`), and refreshed entries on delete failure.
   - [`web-frontend/src/components/tasks/TaskDetailDrawer.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/tasks/TaskDetailDrawer.tsx): Refreshes `getTaskTimeEntries` in `handleDecideTimeEntry` catch blocks to re-sync committed approval state after conflicts.

---

## 4. Verification Matrix (`PHX-009` Timesheet Matrix)

Verified in both [`time-tracking.service.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/time-tracking.service.spec.ts), [`phoenix-authz-policy.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/phoenix-authz-policy.spec.ts), and PostgreSQL 16 [`attendance-adjustments-time-part02-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-adjustments-time-part02-postgres.e2e-spec.ts):

| Actor | Task / Project Visibility | `TIME_TRACKING_READ` Scope | Visible Entries on Shared Task | Aggregate / Project Total | Result |
|---|---|---|---|---|---|
| Employee A | Readable shared task (`120m` own + `180m` peer) | `OWN` | Only Employee A's entry (`120m`) | `120m` (direct lookup of peer returns `403`) | **PASS** |
| Employee B | Readable shared task (`120m` peer + `180m` own) | `OWN` | Only Employee B's entry (`180m`) | `180m` (direct lookup of peer returns `403`) | **PASS** |
| Scoped Manager A | Readable shared task (`empA` `120m`, `empB` `180m`) | `TEAM` | Only Employee A (`120m`) | `120m` | **PASS** |
| Authorized Manager (over both) | Readable shared task | `ALL` (on accessible project) | Both entries (`120m` + `180m`) | `300m` | **PASS** |
| Manager without restricted-project access | Restricted project (`300m` entry) | `ALL` | Excluded by project boundary (`0` entries) | Excluded from totals (`403` on direct lookup) | **PASS** |
