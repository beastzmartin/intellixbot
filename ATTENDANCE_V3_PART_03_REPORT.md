# Intellix.Bot — Attendance 3.0 Part 03 Delivery Report
**Advanced Shift, Roster & Workforce Scheduling Engine**  
**Date**: 2026-12-07  
**Branch**: `feat/mobile-app` (uncommitted alongside concurrent Automation Studio Parts 5–8 & Attendance 3.0 Parts 01–02 edits; commit by explicit path slice)

---

## 1. Executive Summary

Attendance 3.0 Part 03 upgrades Intellix.Bot’s HRMS shifts, roster entries, workforce swap/replacement workflows, attendance reconciliation, payroll shift allowances, Web Scheduling Studio, and Mobile Shifts experience into a unified, enterprise-grade **Shift, Roster & Workforce Scheduling Engine** — strictly extending existing `HrModule` and `HrmsModule` infrastructure rather than building a parallel scheduling or calculation stack.

Backward compatibility is preserved across all existing contracts:
- Direct `PUT /hrms/roster` calls continue defaulting `publishState` to `'PUBLISHED'` for legacy single-call roster writes.
- Attendance-only workspaces (`wsB1` / `wsA2` without HRMS subscription) remain strictly isolated (`403 HRMS_SUBSCRIPTION_REQUIRED` on `/hrms/*`), while Attendance + HRMS workspaces seamlessly combine Part 02 `AttendancePolicy` governance with Part 03 shift/roster schedules.
- Locked attendance periods (`HrmsAttendancePeriod.status === 'LOCKED'`) and finalized payroll records (`payrollLockedAt` / `periodLockedAt`) reject retroactive shift/roster mutations while historical shift versions (`HrmsShiftDefinitionVersion` + `AttendanceRecord.shiftVersion`) remain pinned across attendance recalculation and payroll runs.
- Scheduling candidate recommendations (`rankSchedulingCandidates`) are 100% deterministic with zero external AI calls or wallet charges (`DEC-267`).

---

## 2. Database Schema & Additive Migration

- **Schema & Migration**:
  - [`backend/prisma/schema.prisma`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/schema.prisma)
  - [`backend/prisma/migrations/20270103000000_attendance_scheduling_engine/migration.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270103000000_attendance_scheduling_engine/migration.sql)
  - Companion rollback: [`backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/rollbacks/20270103000000_attendance_scheduling_engine.down.sql)
- **Extended Existing Models**:
  - `AttendanceRecord`: added `shiftVersion`.
  - `HrmsWorkspaceSettings`: added `schedulingConfig`.
  - `HrmsShiftDefinition`: added `status`, `version`, `category`, `earlyDepartureGraceMinutes`, `maxDailyWorkMinutes`, `rotationPatternId`, `templateSourceId` (alongside complete API/UI persistence for `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, and `requiredMethods`).
  - `HrmsShiftAssignment`: added `rotationPatternId`, `rotationStartDate`.
  - `HrmsShiftRosterEntry`: added `publishState`, `publishedAt`, `publishedVersion`, `publicationId`, `shiftVersion`, `acknowledgedAt`, `acknowledgedBy`.
  - `HrmsWorkforceRequest`: added `peerStatus`, `peerRespondedAt`, `peerEmployeeId`, `openShiftId`, `expiresAt`.
- **New Models**:
  - `HrmsShiftDefinitionVersion` (`hrms_shift_definition_versions`) — immutable shift snapshots captured whenever a shift definition is created/updated.
  - `HrmsRotationPattern` (`hrms_rotation_patterns`) — repeatable multi-day sequences (`sequence`, `cycleDays`, rest rules, work modes).
  - `HrmsRosterPublication` (`hrms_roster_publications`) — immediate & scheduled publication metadata, `snapshotHash`, affected employee list, and publication notes.
  - `HrmsStaffingRequirement` (`hrms_staffing_requirements`) — minimum/target headcount rules by department, branch/location, role/designation, shift, and day-of-week.
  - `HrmsOpenShift` (`hrms_open_shifts`) — claimable/assignable open slots with claim window, capacity, notes, and expiration tracking.
  - `HrmsEmployeeAvailability` (`hrms_employee_availability`) — recurring day preferences, preferred/avoided shifts, overtime opt-in, and temporary blocked/available windows.

---

## 3. Core Shift & Multi-Segment Split Calculation Engine

Implemented inside [`attendance-calculator.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calculator.ts) and [`attendance-policy.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-policy.domain.ts):

1. **All Shift Types Completed**:
   - **Fixed shifts**, **Flexible shifts** (`flexCoreStart` / `flexCoreEnd` core-hour breach checks emitting `CORE_HOURS_BREACH` / `CORE_END_EARLY_EXIT`), **Rotational shifts**, **Overnight shifts** (automatic cross-midnight inference when `endMinutes <= startMinutes`, preserving the original operational `dateKey` across checkout, breaks, and overtime), **Split shifts**, **Part-time shifts**, and **Temporary/Custom shifts**.
   - **Completed Field Mappings**: `paidBreakMinutes`, `halfDayMinutes`, `flexCoreStart`, `flexCoreEnd`, `requiredMethods`, `earlyDepartureGraceMinutes`, and `maxDailyWorkMinutes` (`EXCEEDED_SHIFT_MAX_DAILY_HOURS`).
   - **Policy Integration**: [`mergeShiftAndAttendancePolicy`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts#L735) merges shift overrides (`shiftRequiredMethods`, `earlyDepartureGraceMinutes`, `maxDailyWorkMinutes`, flex windows, breaks) cleanly onto Part 02 `AttendancePolicyRuleSet`.
2. **Multi-Segment Split Shifts**:
   - [`resolveSplitSegmentAnchors`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calculator.ts#L371) normalizes segment definitions (`id ?? key`, `label ?? name`, `isOptional ?? required === false`), detects cross-midnight segments, and computes paid/unpaid expected windows.
   - Midpoint-clamped session matching attributes check-in/out sessions unambiguously to scheduled segments, excludes unscheduled inter-segment gaps from worked hours and overtime, tracks per-segment lateness/early exit, and emits `MISSING_SEGMENT_PUNCH` / `OPTIONAL_SKIPPED` outcomes.
   - [`validateShiftDefinitionConfig`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts#L124) prevents overlapping split segments and invalid core windows before shift creation/activation.
3. **Global DTO Validation Fix (`DEC-268`)**:
   - Because NestJS `ValidationPipe` runs with `transform: true` and `enableImplicitConversion: true` across `main.ts` and test fixtures, inline object-array DTOs stripped elements to empty `[]` during transformation. Wrapped array items in explicit nested classes (`SplitShiftSegmentDto`, `RotationSequenceSlotDto`, `RosterDraftEntryItemDto`, `TemporaryAvailabilityBlockDto`) with `@ValidateNested({ each: true })` and `@Type(...)` in [`hrms-workforce.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-workforce.dto.ts) and [`hrms-scheduling.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-scheduling.dto.ts).

---

## 4. Shift Library, Rotations, Roster Planner & Publish Lifecycle

Implemented across [`hrms-shifts-holidays.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts), [`hrms-scheduling.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-scheduling.service.ts), [`hrms.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms.controller.ts), and [`scheduling-engine.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts):

- **Shift Library & Historical Version Fidelity**:
  - `upsertShift`, `duplicateShift`, `updateShiftStatus`, and `listShiftVersions` (with version-to-version diff comparison) maintain immutable snapshots in `HrmsShiftDefinitionVersion`.
  - [`AttendanceReconciliationService`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts) and [`HrmsPayrollRunsService`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) pin `shiftVersion` on `AttendanceRecord`, computing allowances (including `PER_HOUR` allowances) from the pinned historical shift version while giving published `OFF` / `HOLIDAY` / `WORKING` roster overrides precedence over default weekend rules in [`HrmsAttendancePeriodService`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts).
- **Rotation Patterns**:
  - [`expandRotationPattern`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts#L249) + `upsertRotationPattern`, `previewRotationSchedule`, and idempotent `applyRotationSchedule` expand repeatable sequences (`sequence`, `cycleDays`, rest days, shift references) with conflict evaluation before roster writes.
- **Draft Isolation, Diff Preview, Scheduled Publish & Selective Notifications (`DEC-266`)**:
  - `saveDraftBatch`, `bulkAssignRoster`, and `copyRosterPeriod` stage `DRAFT` `HrmsShiftRosterEntry` rows without affecting live `AttendanceReconciliationService`, period closing, or employee schedule views until published.
  - `getPublicationDiff` compares draft changes vs current published state before publishing.
  - `publishRoster` creates `HrmsRosterPublication` (immediate or scheduled `publishAt`), promotes due drafts, skips locked attendance/payroll dates cleanly, triggers `notifyAffectedEmployeesOnPublish` (`hrms.roster.published`) strictly for employees whose effective shift/status changed, and supports employee `acknowledgeRoster`.
  - Scheduled publications are released automatically by `HrmsSchedulingService.processScheduledPublications` inside [`HrmsAutomationService`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-automation.service.ts#L935) (`Domain 9: Scheduling Lifecycle`).

---

## 5. Conflict Engine, Swaps, Open Shifts, Coverage & Availability

- **Conflict & Compliance Engine**:
  - [`evaluateScheduleConflicts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts#L323), `checkSlotConflicts`, `getConflictCenter`, and `getSchedulingConfig` / `updateSchedulingConfig` detect double-assignments, minimum rest-gap breaches between consecutive shifts, max consecutive workdays, weekly hour ceilings, availability conflicts, holiday/leave collisions, and locked attendance/payroll period constraints (with configurable blocking vs warning severity).
- **Staffing Coverage & Deterministic Candidate Ranking (`DEC-267`)**:
  - `upsertStaffingRequirement`, `deleteStaffingRequirement`, `getStaffingCoverage`, and `suggestCandidatesForSlot` calculate per-day/shift staffing ratios vs targets and rank eligible candidates deterministically via [`rankSchedulingCandidates`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts#L658) using availability, rest-gap compliance, shift compatibility, weekly hour headroom, and workload fairness — with **zero AI calls or wallet charges**.
- **Open-Shift Marketplace (`pg_advisory_xact_lock`)**:
  - `createOpenShift`, `claimOpenShift`, `assignOpenShift`, and `cancelOpenShift` guard concurrent employee claims with PostgreSQL `pg_advisory_xact_lock`, preventing double-claims and automatically updating roster entries cleanly.
- **Peer-Accepted Swaps, Replacements & Workforce Requests**:
  - `createWorkforceRequest`, `peerRespondWorkforceRequest` (`ACCEPT` / `DECLINE`), `withdrawWorkforceRequest`, `decideWorkforceRequest` (enforcing `HRMS_WORKFORCE_REQUESTS_APPROVE`), and transactional `reconcileWorkforceRequest` atomically execute approved `SHIFT_EXCHANGE`, `SHIFT_REPLACEMENT`, `OPEN_SHIFT_CLAIM`, and `SHIFT_CHANGE` mutations and hydrate `shift` / `openShift` references safely across queries.
- **Availability, Analytics, Notifications & Automation**:
  - `getAvailability`, `upsertAvailability`, `listTeamAvailability`, and `getSchedulingAnalytics` power self-service scheduling preferences and manager planning insights.
  - Notification events registered in [`notification-event-registry.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/constants/notification-event-registry.ts): `hrms.shift.assigned`, `hrms.roster.published`, `hrms.shift.upcoming`, `hrms.open_shift.available`, `hrms.schedule.conflict_detected`, `hrms.staffing.below_requirement`, alongside `hrms.workforce_request.requested` and `hrms.workforce_request.decided`.
  - `HrmsAutomationService` Domain 9 sweep (`runWorkspaceSweepInternal`) processes scheduled `HrmsRosterPublication` releases, marks expired swap/claim requests & `HrmsOpenShift` records as `'EXPIRED'`, and dispatches upcoming shift reminders (`hrms.shift.upcoming`).

---

## 6. Web & Mobile Frontend Deliverables

- **Web Frontend ([`hrms.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms.api.ts), [`app/hrms/shifts/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/shifts/page.tsx))**:
  - Upgraded `/hrms/shifts` into a **6-tab Scheduling Studio** (`Roster Planner`, `Shift Templates`, `Rotations & Rules`, `Staffing & Open Shifts`, `Swaps & Availability`, `Conflicts & Analytics`) powered by 6 modular components in `web-frontend/src/components/hrms/scheduling/`:
    1. [`RosterPlannerTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/RosterPlannerTab.tsx) — Daily/Weekly/Monthly views, department/branch/employee grouping, pagination, drag-and-drop cell assignment, undo history, bulk assignment, period copy, draft staging, diff preview, and immediate/scheduled publish + acknowledgment.
    2. [`ShiftTemplatesTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/ShiftTemplatesTab.tsx) — Full shift template editor (fixed, flex core hours, overnight cross-midnight, multi-segment split builder, breaks, allowances, required methods), duplication, archive/status transitions, and version history diff viewer.
    3. [`RotationsTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/RotationsTab.tsx) — Rotation pattern builder, cycle preview calendar, and one-click conflict-checked application.
    4. [`StaffingOpenShiftsTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/StaffingOpenShiftsTab.tsx) — Staffing targets, coverage bars, deterministic candidate ranking modal, and open shift publishing/claim/assignment.
    5. [`SchedulingRequestsAvailabilityTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/SchedulingRequestsAvailabilityTab.tsx) — Peer swap response (`Accept`/`Decline`), request submission/withdrawal/manager approval, and employee recurring/temporary availability editor.
    6. [`OverviewConflictsSettingsTab.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/hrms/scheduling/OverviewConflictsSettingsTab.tsx) — Conflict center, scheduling compliance settings, holiday calendar management, and scheduling analytics.
  - Added [`hrms-scheduling-v3.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/tests/unit/hrms-scheduling-v3.test.ts) verifying Part 03 API surface coverage and React Rules-of-Hooks integrity across all scheduling UI files.
- **Mobile Frontend ([`openapi.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/generated/openapi.ts), [`capabilities.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/access/capabilities.ts), [`config/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/config/api.ts), [`features/hrms/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/api.ts), [`HrmsShiftsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsShiftsScreen.tsx))**:
  - Added `hrms.shiftsManage` capability gated strictly by org workspace + `HRMS_SHIFTS_MANAGE` / `HRMS_WORKFORCE_REQUESTS_APPROVE`.
  - Upgraded `HrmsShiftsScreen` with 5 tabs (`Schedule` with Today’s Shift Hero, split-segment list, Weekly/Monthly toggle, and Publish Acknowledge; `Open` shifts with one-tap claim; `Requests` with Peer Swap Accept/Decline, Withdraw, and Manager Approve/Reject; `Availability` recurring day & OT opt-in preferences; and manager-only `Coverage` team coverage + active conflict list).
  - Updated [`mobile-frontend/tests/unit/hrms.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/tests/unit/hrms.test.ts) validating Part 03 paths, Zod schemas, and manager capability gating.

---

## 7. Key Defects Found & Resolved During Verification

1. **`enableImplicitConversion` Stripping Nested Array Objects (`DEC-268`)**: NestJS `ValidationPipe` with `enableImplicitConversion: true` converted inline TS array-of-object payloads (`splitSegments`, `sequence`, `entries`, `temporaryBlocks`) into empty `[]`. Fixed by defining explicit DTO classes with `@ValidateNested({ each: true })` + `@Type(...)`.
2. **`HrmsWorkforceRequest` Non-Relation FK Lookups**: `HrmsWorkforceRequest` stores `shiftId` and `openShiftId` without Prisma relation fields; queries in `HrmsShiftsHolidaysService` now hydrate related shifts/open-shifts explicitly.
3. **`HrmsTeam` vs `Team` FK & Entitlement Revocation in Fixtures**: Aligned team targeting on `Employee.teamId` (`HrmsTeam`) and updated Attendance-only E2E fixtures to explicitly revoke default plan `HRMS` sub-keys when testing Attendance-without-HRMS boundaries.
4. **Web Test Runner ESM Compatibility & Mobile Typography/Lint**: Replaced extensionless Next.js imports in `hrms-scheduling-v3.test.ts` with TypeScript AST verification under Node `--experimental-strip-types --test`, updated `HrmsShiftsScreen` `<Text variant="body">` props to `"bodyMd"` with nullable narrowing on `todaySlot.shift`, and added explicit braces to satisfy ESLint `curly` (`0` errors, `0` warnings).

---

## 8. Verification Ledger

### Database & Prisma (`backend/`)
- `npx prisma validate` → **exit 0**
- `npx prisma generate` → **exit 0**
- `DATABASE_URL=.../task_management_hierarchy_test npx prisma migrate deploy` → **exit 0** (`59` migrations applied, including `20270103000000_attendance_scheduling_engine`)

### Backend Typecheck, Build, OpenAPI & Unit Tests (`backend/`)
- `NODE_OPTIONS="--max-old-space-size=4096" npm run typecheck` (`tsc --noEmit`) → **exit 0**
- `NODE_OPTIONS="--max-old-space-size=4096" npm run build` (`nest build`) → **exit 0**
- `NODE_OPTIONS="--max-old-space-size=4096" npm run openapi:export` → **exit 0** (`contracts/api/openapi.json` updated)
- `NODE_OPTIONS="--max-old-space-size=4096" npx jest test/unit/hr/attendance-calculator.spec.ts test/unit/hr/attendance-policy.domain.spec.ts test/unit/hrms/scheduling-engine.domain.spec.ts test/unit/hrms-workforce.spec.ts --runInBand` → **PASS: 4/4 suites, 36/36 tests** (`0` failed, `0` skipped)

### Backend PostgreSQL 16 E2E Suites (`backend/`, sequential on `task_management_hierarchy_test` after final backend edit)
- `test/e2e/attendance-v3-part03-postgres.e2e-spec.ts` → **PASS (`4/4`)**
- `test/e2e/attendance-v3-part01-postgres.e2e-spec.ts` → **PASS (`3/3`)**
- `test/e2e/attendance-v3-part02-postgres.e2e-spec.ts` → **PASS (`6/6`)**
- `test/e2e/attendance-workforce-v2.e2e-spec.ts` → **PASS (`5/5`)**
- `test/e2e/attendance-platform-ecosystem.e2e-spec.ts` → **PASS (`4/4`)**
- `test/e2e/hrms-attendance-deep-integration.e2e-spec.ts` → **PASS (`5/5`)**
- `test/e2e/hrms-attendance-v2-deep-integration.e2e-spec.ts` → **PASS (`4/4`)**
- **Combined Attendance/HRMS PG16 E2E Total**: **7/7 suites, 31/31 tests PASS (`0` failed, `0` skipped)**

### Web Frontend (`web-frontend/`)
- `NODE_OPTIONS="--max-old-space-size=4096" npm run build` (`next build`) → **exit 0** (`112/112` pages)
- `npm run typecheck` (`tsc --noEmit`) → **exit 0** (`0` errors)
- `npm run test` → **PASS: 43/43 suites, 231/231 tests** (`0` failed, `0` skipped, including `tests/unit/hrms-scheduling-v3.test.ts`)

### Mobile Frontend (`mobile-frontend/`)
- `npm run check:api-drift` → **OK** (`generated types match the OpenAPI contract`)
- `npm run check:permissions-drift` → **OK** (`300 permission keys match the backend registry`)
- `npm run typecheck` (`tsc --noEmit`) → **exit 0** (`0` errors)
- `npx eslint src/access/capabilities.ts src/config/api.ts src/features/hrms/api.ts src/features/hrms/screens/HrmsShiftsScreen.tsx tests/unit/hrms.test.ts` → **exit 0** (`0` errors, `0` warnings)
- `npx jest tests/unit/hrms.test.ts tests/unit/capabilities.test.ts --verbose` → **PASS: 2/2 suites, 15/15 tests** (`0` failed, `0` skipped)
- `npm test` → **PASS: 64 suites passed, 12 suites skipped (64 of 76 total); 1,073 tests passed, 72 skipped (1,145 total); 0 failed** (12 skipped suites reflect existing Jest device/live environment gating)

---

## 9. Known Gaps & Operational Next Steps

- **Interactive Browser & Device QA (`ATT-V3-P3-001`)**: Signed-in light/dark browser walkthrough of `/hrms/shifts` (all 6 tabs) and native iOS/Android manual verification of `HrmsShiftsScreen` remain pending live manual QA.
- **Dev DB Migration Sync (`ATT-V3-P3-002`)**: Run `cd backend && npx prisma migrate deploy` on `task_management_dev` before booting local dev servers so `20270103000000_attendance_scheduling_engine` matches schema (`deploy-backend.sh` handles production VPS safely with pre-migration backups per `AGENTS.md` §4).
- **Commit Hygiene**: Commit changes by explicit file paths rather than `git add -A`, as `feat/mobile-app` holds uncommitted concurrent changes from Automation Studio Parts 5–8 and Attendance 3.0 Parts 01–02.
