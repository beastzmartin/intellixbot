# Project Phoenix Phase 06 — Part 2 Completion Report (`PHX-025`)

**Date**: 2026-12-16
**Branch**: `fix/bugs-and-misc-improvements`
**Base Commit**: `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–06 Part 2 working tree)
**Canonical Finding**: `PHX-025` (**P0**, original severity preserved) → **`VERIFIED_FIXED`** (all 11 independent evidence components verified on real PostgreSQL 16; `FD-02` single-owner SMB policy remains explicitly fail-closed pending Founder decision)

---

## 1. Actual Changed & Added Files

| File | Summary of Change |
| --- | --- |
| [payroll-maker-checker.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/payroll-maker-checker.ts) | New pure domain helper: person-level SoD (`assertPayrollMakerCheckerIndependence`), affected-employee CoI (`403 SELF_APPROVAL_DISALLOWED`), deterministic Decimal payload hash (`computeRetroReviewPayloadHash` + `assertRetroReviewPayloadMatches`), deterministic UUIDv5-shaped outbox IDs (`deterministicPayrollEventId`) |
| [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Repaired `decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun`, `approveRun`, `reconcileApprovalOutcome`, `createRun`, `getDashboard`, `listRetroAdjustments`, `previewRetroAdjustmentValuation`; added `createRetroAdjustment`, `updatePendingRetroAdjustment`, `cancelPendingRetroAdjustment`, `decideRunReversal`, `cancelPendingRunReversal`; atomic sorted advisory locks + live `lockActorAuthority` + in-TX `HrmsAuditLog` & `OutboxEvent` |
| [hrms-payroll.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms-payroll.controller.ts) | Added create/update/cancel pending retro endpoints, strict `DecideRetroAdjustmentDto` validation, `POST runs/:runId/reversal/decide` (`DecidePayrollReversalDto`), `POST runs/:runId/reversal/cancel`, and `idempotencyKey` forwarding |
| [hrms-payroll.dto.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-payroll.dto.ts) & [hrms-part10.dto.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-part10.dto.ts) | Added strict `class-validator` DTOs for retro creation/edit/decision, run reversal decision, and optional `idempotencyKey` |
| [hrms-access.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-access.service.ts) | Added `lockAndReassertPayrollAccess(tx, ...)` wrapping `AuthorizationService.lockActorAuthority` inside financial decision transactions |
| [attendance-reconciliation.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts) | Added `reversalOfId: null` guard to pending retro upsert lookup so attendance edits never touch pending retro reversal requests |
| [hrms-payroll.api.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms-payroll.api.ts), [hrms.api.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms.api.ts), [runs/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/payroll/runs/page.tsx) | Minimal client updates: self-approval UI guard (`useAuth()`), `Approve reversal` / `Reject reversal` actions with `expectedSnapshotHash`, `expectedReviewHash` binding on retro decide, distinct `Reversal Request` pending badges |
| [payroll-maker-checker-part02.spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hrms/payroll-maker-checker-part02.spec.ts) | New backend unit test suite (`5/5` PASS) |
| [payroll-maker-checker-part02-postgres.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/payroll-maker-checker-part02-postgres.e2e-spec.ts) | New real PG16 E2E suite covering `MC-01..10`, `RETRO-01..08`, `REV-01..10`, `CT-01..11`, `FAIL-01..06`, `SEC-01..10`, and `§46` Scenarios A/B/C (`4/4` PASS) |
| [payroll-payslip-identity-part01-postgres.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/payroll-payslip-identity-part01-postgres.e2e-spec.ts) | Updated `PAY-03` reversal step to use the new two-step initiation (`prep`) + independent approval (`approver`) contract (`4/4` PASS) |
| [phx025-payroll-maker-checker.test.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/tests/unit/phx025-payroll-maker-checker.test.ts) | New Web frontend contract tests (`4/4` PASS) |

---

## 2. Verification Summary

| Check | Outcome | Details |
| --- | --- | --- |
| `PHX-025` PG16 E2E (`payroll-maker-checker-part02-postgres.e2e-spec.ts`) | **PASS** | `1/1` suite, `4/4` tests (`16.93s`) on real PostgreSQL 16 |
| Part 6.1 + Phase 05 + HRMS Security PG16 Regressions (7 suites) | **PASS** | `7/7` suites, `40/40` tests (`74.04s`) on real PostgreSQL 16 — zero regressions |
| Backend HRMS + My Workplace + Decimal Unit Tests | **PASS** | `11/11` suites, `106/106` tests (`21.23s`) |
| `npx prisma validate` | **PASS** | Schema valid (`0` errors; no migration required for Part 6.2) |
| `npx eslint --quiet` (changed domain modules) | **PASS** | `0` errors |
| Backend clean production build (`nest build`) | **PASS** | Exit `0` (`1m51s`) |
| Web Frontend `npm test` | **PASS** | `75/75` suites, `344/344` tests (`phx025` `4/4` + `phx024` `5/5`) |
| Web Frontend `tsc --noEmit` | **BLOCKED (external `PHX-037`)** | `0` errors in `src/` and `tests/`; `8` pre-existing external errors in `open-next.config.ts` and stale `.next-*` dirs |

---

## 3. Migration Status

- **Migration Required**: **No** (`NOT_APPLICABLE` for Part 6.2). All required fields (`createdById`, `preparedById`, `approvedById`, `approvedAt`, `reversedById`, `reversedAt`, `reversalOfId`, `reversesRunId`, `reversedByRunId`, `status`, `snapshotHash`, `idempotencyKey`, and `Decimal` columns) already exist in `schema.prisma` (from prior migrations including Phase 05 Part 3 `20270124000000` and Phase 06 Part 1 `20270129000000`).
- **Historical Data Protection**: Existing finalized runs, historical published payslips, and historical retro adjustments are never rewritten or deleted.

---

## 4. `PHX-025` Independent Evidence Components (§54)

| Component | Status |
| --- | --- |
| 1. Pending correction initiation | `VERIFIED_FIXED` |
| 2. Stable initiator identity | `VERIFIED_FIXED` |
| 3. Role-switch self-approval protection | `VERIFIED_FIXED` |
| 4. Legitimate independent approval | `VERIFIED_FIXED` |
| 5. Existing conflict-of-interest enforcement | `VERIFIED_FIXED` |
| 6. Retro reversal authorization | `VERIFIED_FIXED` |
| 7. Full payroll reversal authorization | `VERIFIED_FIXED` |
| 8. Compensating financial effect consistency | `VERIFIED_FIXED` |
| 9. Concurrent approval protection | `VERIFIED_FIXED` |
| 10. Historical financial preservation | `VERIFIED_FIXED` |
| 11. Single-owner policy disposition | `VERIFIED_FIXED` (fail-closed enforced; `FD-02` logged for Founder governance) |

---

## 5. Unresolved Product Decisions & Handoff to Part 6.3 (`PHX-026`)

- **`FD-02` (Owner: Founder)**: Single-owner / single-seat SMB payroll correction approval policy. Code enforces strict fail-closed dual-person separation of duties until explicitly authorized otherwise.
- **Residual Account-Linkage Limitation (Owner: Security / Product)**: Person identity maps to authenticated `User.id`; detecting one physical person operating two unlinked phone numbers / accounts is outside current identity infrastructure.
- **Unresolved Downstream Scope (DO NOT claim fixed)**: `PHX-026` (Expenses, Loans, Benefits & Performance approval engine — Part 6.3), `PHX-005` / `PHX-027` (Recruitment, Offboarding & Public Careers — Part 6.4), `PHX-028` LocationRetention facet, `PHX-033` archival/cascade retention, and `PHX-037` local Web Next 16 build deps.
- **Handoff to Part 6.3**: Reuse `HrmsAccessService.lockAndReassertPayrollAccess` / `AuthorizationService.lockActorAuthority`, deterministic sorted `pg_advisory_xact_lock`, conditional atomic `PENDING` row claims, fail-closed `decideLinkedApproval` propagation (never swallowing errors in `catch {}`), and in-TX `HrmsAuditLog` + deterministic `OutboxEvent` persistence.
