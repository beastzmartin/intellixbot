# Phase 05 · Part 04 — 01: Offline Attendance Synchronization (`PHX-036` Offline Scope)

**Branch / Base Revision:** `fix/bugs-and-misc-improvements` @ `2401b66` (+ uncommitted Phase 02–05 working tree)  
**Scope:** Implementation Group A (§08–§19) — Durable persistence, stable logical event identity, dependent punch ordering, client/server deduplication, workspace/account isolation, session recovery, bounded retries, and offline sync UX.

---

## 1. End-to-End Architecture & Confirmed Fixes

Trace: User punch/break action -> Local verification & policy check -> `generateUuidV4()` logical `idempotencyKey`/`clientEventId` -> Single captured `occurredAt`/`clientRecordedAt` -> Durable AsyncStorage persistence BEFORE in-memory commit & pending UI display -> Connectivity (`NetInfo`) / foreground (`AppState` `'active'`) / attendance mount / manual retry triggers -> Single-flight `flushScope` ordered by lifecycle -> `POST /workspaces/:workspaceId/attendance/offline-sync` -> `AttendanceService.runWithEmployeeLock` (`pg_advisory_xact_lock`) -> Authoritative PG16 commit (`SYNCED`, `DUPLICATE_IDEMPOTENT`, `CONFLICT`, `REJECTED`).

### Key Corrections Implemented

1. **Durable Write-Before-Display & Atomic Persistence ([`outboxQueue.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/outboxQueue.ts)):**
   - Added single-flight `loadPromise` in `ensureLoaded()` so cold restarts cannot lose or overwrite queued items during concurrent initial reads.
   - Replaced write-after-mutate with atomic write-before-memory commit (`commitItems`, `commitReceipts`), refusing optimistic pending/break states when AsyncStorage persistence throws ([`useTodayAttendance.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/useTodayAttendance.ts), [`MobileFieldDutyPanel.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/MobileFieldDutyPanel.tsx)).
   - Deduplicated `enqueueAttendancePunch` on `(scope, idempotencyKey | clientEventId)` while preserving original `clientRecordedAt` / `occurredAt`.

2. **Stable Logical Identity & Sync State Machine ([`syncEngine.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/offline/syncEngine.ts), [`attendanceOfflineService.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/attendanceOfflineService.ts)):**
   - Replaced `Date.now()` fallback keys in `useTodayAttendance` and `MobileFieldDutyPanel` with RFC 4122 `generateUuidV4()` generated once per logical event.
   - Wrapped `executor` in `try/catch` so crashed executions transition back cleanly via `retryCount` / `lastAttemptAt` / `nextRetryAt` (bounded backoff `15s * 2^(n-1)`, capped at `8` retries -> `RETRY_LIMIT_EXCEEDED`), never leaving items stranded in `'syncing'`.
   - Classified HTTP `401` and `REAUTH_REQUIRED` / `SESSION_EXPIRED` / `TOKEN_EXPIRED` as `'reauth_required'` -> queue item status `'auth_required'`, pausing further deliveries for that account until fresh authentication resumes it (`resumeAuthPausedForAccount`).

3. **Workspace & Account Isolation ([`SessionManager.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/session/SessionManager.ts), [`navigation/index.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/navigation/index.tsx), [`AccountHomeScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/AccountHomeScreen.tsx), [`DevicesScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/account/screens/DevicesScreen.tsx)):**
   - Bound every queued entry strictly to `{ accountId, workspaceId }` (`scope`); switching from Workspace A to Workspace B never rewrites or submits Workspace A punches against Workspace B headers.
   - Explicit sign-out warns via `ConfirmActionSheet` when `outboxQueue.getPendingForAccountCount(uid) > 0` and clears only `explicitAccountId` (`consumeExplicitSignOutAccountId()`), preserving other accounts' queues; unexpected refresh expiry calls `pauseAccountForReauth(lastAccountId)` rather than discarding recoverable punches.

4. **Dependent Ordering & Server Deduplication ([`attendance.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts)):**
   - `syncOfflineEvents` sorts batch entries deterministically (`occurredAt` + tie-breaker `CHECK_IN < BREAK_START < WORK_MODE_SWITCH < FIELD_VISIT_CHECK_IN < FIELD_VISIT_COMPLETE < BREAK_END < CHECK_OUT`).
   - Tightened replay timestamp tolerance (`maxOccurredAtSkewMs: 1_000`), preserved `verificationStatus` across `DUPLICATE_IDEMPOTENT` and PostgreSQL `P2002` concurrency paths, and tracked `failedCheckInDates` across early rejections and inner outcomes so dependent `BREAK_*` / `CHECK_OUT` events fail safely as `PREDECESSOR_PUNCH_FAILED`.
   - Client `syncEngine.ts` likewise halts dependent `attendance.punch` events in a scope once an earlier attendance event fails/conflicts/expires/pauses (`attendanceHaltedInScope`), without blocking unrelated accounts or workspaces.

5. **Targeted UX Updates ([`TodayAttendanceCard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx), [`i18n/index.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/i18n/index.ts)):**
   - Offline punch capture routes through `performPunch` enforcing `verificationEval.canInitiatePunch`, surfaces `authRequiredOfflineCount` via localized `'sync.authRequired'`, distinguishes `'Awaiting review'` vs `'Confirmed'`, and triggers active-workspace flush on `AppState` `'active'`.

---

## 2. Verification Matrix (`OFF-01`..`OFF-12` & `CT-01`..`CT-05`)

| ID | Scenario | Layer Verified | Test Suite & Case | Outcome |
|---|---|---|---|---|
| **OFF-01** | Offline persistence before queued display & storage write failure safety | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-01 & storage failure safety...`) | **PASS** |
| **OFF-02** | Application restart recovery keeping identity & `occurredAt` (`jest.isolateModules`) | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-02 & OFF-10...`) | **PASS** |
| **OFF-03** | Network recovery flush & executor crash recovery | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-03, OFF-05 & runtime crash recovery...`) | **PASS** |
| **OFF-04** | Duplicate delivery produces 1 logical attendance effect (`DUPLICATE_IDEMPOTENT`) | PG16 E2E + Unit | `attendance-offline-part04-postgres.e2e-spec.ts` (`OFF-04, OFF-05...`) | **PASS** |
| **OFF-05** | Lost response after commit + retry recovers original outcome with 0 duplicates | PG16 E2E + Unit | `attendance-offline-part04-postgres` + `phx036-offline-sync` | **PASS** |
| **OFF-06** | Workspace A -> B switch isolates pending punches | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-06 & OFF-07...`) | **PASS** |
| **OFF-07** | Account switch prevents cross-account visibility/submission | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-06 & OFF-07...`) | **PASS** |
| **OFF-08** | Expired token pauses queue in `auth_required` and resumes on re-auth | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-08: HTTP 401 pauses queue...`) | **PASS** |
| **OFF-09** | Permanent `403` denial & backoff cap stop infinite retry loops | Mobile Jest | `phx036-offline-sync.test.ts` (`OFF-09 & OFF-12...`) | **PASS** |
| **OFF-10** | Original `occurredAt` timestamp preserved through cold restart & PG16 replay | PG16 E2E + Unit | `attendance-offline-part04-postgres` + `phx036-offline-sync` | **PASS** |
| **OFF-11** | Late offline event targeting closed/finalized period blocked (`PAYROLL_PERIOD_LOCKED`) | PG16 E2E | `attendance-offline-part04-postgres` (`OFF-11 & CT-04`) | **PASS** |
| **OFF-12** | Dependent ordering (`CHECK_IN` -> `CHECK_OUT`) & `PREDECESSOR_PUNCH_FAILED` | PG16 E2E + Unit | `attendance-offline-part04-postgres` (`OFF-12`) + `phx036-offline-sync` | **PASS** |
| **CT-01** | Concurrent duplicate replay across two independent DB pools/services | PG16 E2E | `attendance-offline-part04-postgres` (`CT-01 & CT-02`) | **PASS** |
| **CT-02** | Same `idempotencyKey` + conflicting payload rejected (`IDEMPOTENCY_CONFLICT`) | PG16 E2E | `attendance-offline-part04-postgres` (`CT-01 & CT-02`) | **PASS** |
| **CT-03** | Overlapping online check-in + delayed offline replay under advisory lock | PG16 E2E | `attendance-offline-part04-postgres` (`CT-03`) | **PASS** |
| **CT-04** | Offline replay vs locked/finalized period keeps snapshot immutable | PG16 E2E | `attendance-offline-part04-postgres` (`OFF-11 & CT-04`) | **PASS** |
| **CT-05** | Post-commit synchronization retry yields 0 duplicate sessions/punches/units | PG16 E2E | `attendance-offline-part04-postgres` (`OFF-04, OFF-05, OFF-10 & CT-05`) | **PASS** |
