# Intellix.Bot — Attendance 3.0 Part 02 Delivery Report
**Advanced Attendance Policy & Rules Engine**  
**Date**: 2026-12-07  
**Branch**: `feat/mobile-app` (uncommitted alongside concurrent Automation Studio Parts 5–8 & Attendance 3.0 Part 01 edits; commit by explicit path slice)

---

## 1. Executive Summary

Attendance 3.0 Part 02 upgrades workspace attendance configuration from a single flat settings object (`WorkspaceSettings.attendanceRules`) into a multi-profile, versioned, hierarchical **Attendance Policy & Rules Engine** across PostgreSQL, NestJS Backend, Next.js Web, and React Native Mobile — while reusing the existing `attendance-calculator.ts`, `AttendanceReconciliationService`, `AttendanceService`, and HRMS payroll/period lock safeguards without creating a parallel engine.

Workspaces without explicit policies automatically initialize a backward-compatible Workspace Default Policy (`ensureDefaultPolicyForWorkspace`), keeping all legacy behavior intact — including unrestricted historical regularizations when `regularizationSubmissionWindowDays` is unset (`null`) and holiday overtime recognition (`overtimeMinutes`) under post-approval workflows.

---

## 2. Architecture Overview

1. **Pure Domain Layer (`backend/src/modules/hr/domain/attendance-policy.domain.ts`)**:
   - Defines canonical `AttendancePolicyRuleSet` (55+ normalized fields), `DEFAULT_BREAK_CATEGORIES`, 4 reusable `ATTENDANCE_POLICY_TEMPLATES`, 10 organizational scopes (`POLICY_SCOPE_TYPES`), `validatePolicyRuleSet`, `detectAssignmentConflicts`, `roundTimestampByPolicy`, `resolveUnifiedAttendancePolicy`, `evaluateVerificationRequirements`, and `calculateAttendanceOutcomeWithPolicy`.
   - Delegates base attendance math directly to `calculateAttendanceOutcome` in [`attendance-calculator.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calculator.ts).
2. **Persistence & Versioning (`backend/prisma/schema.prisma`)**:
   - Introduces `AttendancePolicy`, `AttendancePolicyVersion`, `AttendancePolicyAssignment`, and `AttendancePolicyWaiver`, plus additive columns `AttendanceSession.breakCategory` and `HrmsLeaveLedger.expiresAt`.
3. **Policy Orchestration & API (`backend/src/modules/hr/services/attendance-policies.service.ts`, `backend/src/modules/hr/controllers/attendance-policies.controller.ts`)**:
   - Exposes workspace-scoped `/workspaces/:workspaceId/attendance/policies/*` endpoints gated by RBAC (`PermissionKey.ATTENDANCE_VIEW` / `ATTENDANCE_MANAGE`), `EntitlementsService`, and PG advisory locks (`pg_advisory_xact_lock` on `attpol:<workspaceId>`).
   - Scheduled policy versions (`SCHEDULED`) are promoted automatically by `AttendancePoliciesService.processScheduledActivations`, invoked from `AttendanceAutomationService`.
4. **Runtime Enforcement (`attendance-reconciliation.service.ts`, `attendance.service.ts`)**:
   - Resolves employee policy cleanly inside check-in, check-out, breaks, regularizations, manual entries, bulk updates, and nightly sweeps without modifying `WorkspaceSettings` behavior or weakening Platform allowlists / RBAC / locked period boundaries.
5. **Web & Mobile Interfaces**:
   - Web adds a 5-tab Policy Hub inside [`settings/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/settings/page.tsx) and live Employee/Manager summary cards on [`page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/page.tsx) and [`corrections/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/corrections/page.tsx).
   - Mobile upgrades [`AttendanceHomeScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx) and [`TeamAttendanceScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx).

---

## 3. Database Schema & Additive Migration

- **Forward Migration**: [`migration.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270102000000_attendance_policy_engine/migration.sql)
- **Rollback Script**: [`20270102000000_attendance_policy_engine.down.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/rollbacks/20270102000000_attendance_policy_engine.down.sql)
- **Applied Environment**: PostgreSQL 16 test database `task_management_hierarchy_test` (`58` migrations deployed cleanly). Local dev database `task_management_dev` should run `npx prisma migrate deploy` before local server startup (`ATT-V3-P2-002`).

| Model / Column | Purpose |
| :--- | :--- |
| `AttendancePolicy` (`attendance_policies`) | Reusable policy profile with workspace-unique `code`, `name`, `description`, `color`, `status` (`DRAFT` / `SCHEDULED` / `ACTIVE` / `ARCHIVED`), `isDefault`, `isSystemFallback`, `templateKey`, `currentVersionId`, `latestVersionNumber`, and active effective bounds |
| `AttendancePolicyVersion` (`attendance_policy_versions`) | Immutable JSON rule snapshots per version (`DRAFT` / `SCHEDULED` / `ACTIVE` / `SUPERSEDED`), `changeReason`, `effectiveFrom`/`To`, `scheduledFor`, and activation audit |
| `AttendancePolicyAssignment` (`attendance_policy_assignments`) | Multi-scope assignment targeting any of 10 organizational scopes with `priority`, UTC date bounds (`effectiveFrom`/`To`), `isActive`, and cached `scopeTargetLabel` |
| `AttendancePolicyWaiver` (`attendance_policy_waivers`) | Time-bounded employee rule overrides (`overrideRules`, `effectiveFrom`/`To`, `reason`, `status`: `ACTIVE`/`REVOKED`) |
| `AttendanceSession.breakCategory` (`break_category`) | Categorizes break sessions (`LUNCH`, `TEA`, `PERSONAL`, `REST`) |
| `HrmsLeaveLedger.expiresAt` (`expires_at`) | Indexed expiration timestamp for earned Comp-Off leave ledger entries |

---

## 4. Hierarchical Policy Resolution & Conflict Safety

### Scope Hierarchy & Accountless Worker Support
- Supported scopes (`POLICY_SCOPE_TYPES`): `EMPLOYEE`, `TEAM`, `DEPARTMENT`, `BRANCH`, `LOCATION`, `DESIGNATION`, `EMPLOYMENT_TYPE`, `WORK_MODE`, `CATEGORY`, `WORKSPACE`.
- Default resolution order (`DEFAULT_POLICY_SCOPE_PRIORITY`):
  `Platform Restrictions & RBAC` → `Time-Bounded Waivers / Approved HrmsPolicyException` → `EMPLOYEE` → `TEAM` → `DEPARTMENT` → `BRANCH` → `LOCATION` → `DESIGNATION` → `EMPLOYMENT_TYPE` → `WORK_MODE` → `CATEGORY` → `WORKSPACE`.
- Workspaces may reorder middle scopes (`PUT .../policies/priority-order`), while `WORKSPACE` stays lowest fallback and Platform allowlists (`PlatformSettings`) / RBAC / locked period boundaries can never be bypassed.
- Assignment matching supports both app-user employees and accountless workers (`userId: null`) across `departmentId`, `branchId`, `teamId`, `designationId` / `designation`, `categoryId`, `employmentType`, `workMode`, and `workLocation`.
- Date-window checks normalize `refDate`, `effectiveFrom`, and `effectiveTo` against UTC day boundaries (`00:00:00.000Z` to `23:59:59.999Z`), fixing mid-day activation edge cases on same-day dates.

### Pre-Activation Overlap Detection & Immutability
- `detectAssignmentConflicts` flags ambiguous overlapping active assignments at the same `(scopeType, scopeTargetId, priority)` with overlapping date windows; version activation is blocked until conflicts are resolved.
- Each recalculated `AttendanceRecord` stores `calculationMeta.policyVersionId`. Past records re-evaluate using their pinned historical `policyVersionId` unless an admin explicitly runs `POST .../policies/recalculate-unlocked` with `applyCurrentPolicyVersion: true` (and `LOCKED` `HrmsAttendancePeriod` / `payrollLockedAt` records are always skipped).

---

## 5. Rules Engine Coverage

- **Templates**: 4 built-in reusable presets (`STANDARD_OFFICE`, `HYBRID_FLEX`, `FIELD_FORCE`, `SHIFT_MANUFACTURING`), plus duplication (`POST .../policies/:policyId/duplicate`) and draft versioning (`POST .../policies/:policyId/versions`).
- **Working Hours & Rounding**: `SHIFT_BASED`, `FIXED_DURATION`, and `FLEXIBLE` (with `flexCoreStart` / `flexCoreEnd` / `flexibleWindowMinutes`), `minFullDayMinutes`, `minHalfDayMinutes`, `minPayableWorkMinutes`, `undertimeThresholdMinutes`, `maxSessionDurationMinutes`, `allowMultipleSessionsPerDay` / `maxDailySessions`, and derived-only `roundTimestampByPolicy` (`NONE`, `NEAREST`, `UP`, `DOWN`, `FAVOR_EMPLOYEE` at `0|5|10|15|30|60` min) leaving `rawCheckInAt` and `rawCheckOutAt` untouched.
- **Punctuality & Late Budgets**: Configurable arrival `graceMinutes`, `earlyDepartureGraceMinutes`, `allowedLateOccurrencesPerPeriod`, `repeatedLateThresholdPerMonth`, `monthlyLateMinuteAllowance`, `progressiveWarningLevels` (`VERBAL_REMINDER`, `WRITTEN_NOTICE`, `HR_ESCALATION`), plus existing `lateDeduction` rules.
- **Break Categories**: Configurable per-category rules (`LUNCH`, `TEA`, `PERSONAL`, `REST`) with `isPaid`, `minMinutes`, `maxMinutes`, `maxPerDay`, optional scheduled windows, `mandatoryBreakMinimumMinutes`, `mandatoryBreakAfterMinutes`, `unpaidBreakMaxMinutes`, `checkoutDuringBreakPolicy`, and zero double-deduction guarantees.
- **Overtime & Comp-Off**: `overtimeEnabled`, `overtimeRequiresApproval`, `overtimePreApprovalRequired`, `minOvertimeQualificationMinutes`, daily/weekly/monthly caps, `overtimeAutoApproveBelowMinutes`, category multipliers (`weekday`, `weekend`, `holiday`, `night`), and `compOffEnabled` / half-day & full-day thresholds / `compOffExpiryDays`. Holiday/worked extra hours preserve `overtimeMinutes = qualifiedRawOt` under standard post-approval while isolating payable `approvedOvertimeMinutes = approvedOt` (`DEC-262`).
- **Verification Combinations & Geofences**: Per-work-mode boolean DNF verification rules (`verificationCombinations`, e.g., `[['GPS', 'SELFIE']]` or `[['QR', 'GPS']]`), `maxGpsAccuracyMeters`, `allowedLocationIds`, `geofenceEnforcement`, `allowOfflineCheckIn` / `offlineMaxAgeHours`, and `manualEntryMode` (`ALLOWED`, `APPROVAL_REQUIRED`, `PROHIBITED`).
- **Regularization Governance**: `regularizationSubmissionWindowDays` (`null` default preserving legacy unrestricted submissions unless configured by policy), `maxRegularizationRequestsPerMonth`, `regularizationRequireReason`, `regularizationRequireEvidence` (`attachmentAssetId` / `proofUrl`), and `regularizationRequiresApproval`.

---

## 6. Simulator, Recalculation & API Surface

### API Endpoints (`AttendancePoliciesController` — `/workspaces/:workspaceId/attendance/policies`)
- `GET /` (list policies + employee assignment counts + conflict summary)
- `GET /templates`, `GET /metadata`, `GET /my-allowances`, `GET /team-overview`
- `GET /assignments`, `PUT /priority-order`, `POST /:policyId/assignments`, `PATCH /:policyId/assignments/:assignmentId`, `DELETE /assignments/:assignmentId`
- `GET /waivers`, `POST /waivers`, `POST /waivers/:waiverId/revoke`
- `GET /effective/:employeeId` (resolution trace + effective rules + active waivers)
- `POST /simulate` (zero-side-effect current vs proposed rule what-if diff for an employee/synthetic profile)
- `POST /recalculate-unlocked` (dry-run count or actual batch re-evaluation skipping `LOCKED` periods & payroll-locked days)
- `POST /`, `POST /from-template`, `GET /:policyId`, `PATCH /:policyId`, `POST /:policyId/archive`, `POST /:policyId/duplicate`, `POST /:policyId/versions`, `POST /:policyId/versions/:versionId/activate`, `POST /process-scheduled`
- `HRController`: `POST /workspaces/:workspaceId/attendance/break-start` accepts optional `breakCategory` (`BreakStartDto`).
- OpenAPI contract updated in [`contracts/api/openapi.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/openapi.json) (`mobile-frontend/src/api/generated/openapi.ts` synced cleanly via `generate:api`).

---

## 7. Web & Mobile UI Summary

- **Web Frontend**:
  - [`AttendancePoliciesHub.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/attendance/policies/AttendancePoliciesHub.tsx) & [`PolicyRuleEditor.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/attendance/policies/PolicyRuleEditor.tsx) mounted in [`settings/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/settings/page.tsx) (5 tabs: **Policies & Rules**, **Hierarchy & Conflicts**, **Inspector & Waivers**, **Simulator & Recalc**, **Workspace Defaults**).
  - [`EmployeePolicySummaryCards.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/attendance/policies/EmployeePolicySummaryCards.tsx) mounted in [`page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/page.tsx) and [`corrections/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/corrections/page.tsx), surfacing monthly late budget, warning badge, paid break allowance, active comp-off days, monthly correction quota, submission window (`Unlimited` when `null`), and scoped Manager Team Policies & 30d Exceptions roster.
  - Typed client methods added in [`hr.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hr.api.ts).
- **Mobile Frontend**:
  - Updated [`config/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/config/api.ts) and [`features/attendance/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/api.ts) with policy allowances and team overview Zod schemas & fetchers.
  - Updated [`AttendanceHomeScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx) (break category selector chips + My Attendance Policy & Monthly Allowances card) and [`TeamAttendanceScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/screens/TeamAttendanceScreen.tsx) (Team Policies & Exceptions card).

---

## 8. Defects Found & Resolved During Verification

1. **Midnight Effective-Date Comparison Mismatch**: `dateKeyToUtcDate` defaulted to `00:00:00.000Z`, causing same-day policy activations (`now` mid-day) to appear out of range when matching active windows. Fixed by normalizing `effectiveFrom` (`00:00:00.000Z`) and `effectiveTo` (`23:59:59.999Z`) and defaulting unscheduled activations to `effectiveFrom: null`.
2. **Part 01 Unit Test Mock Drift (`attendance-v3-part01.spec.ts`)**: Updating `AttendanceService` to invoke `reconciliation.resolveEffectivePolicyForEmployee` broke 4 Part 01 unit stubs that only mocked `resolvePolicyForEmployee`. Added `resolveEffectivePolicyForEmployee` to those 4 test stubs (`29/29` unit tests passing).
3. **Unrestricted Legacy Regularization Window (`hrms-attendance-deep-integration.e2e-spec.ts`)**: `DEFAULT_ATTENDANCE_POLICY_RULESET.regularizationSubmissionWindowDays` defaulted to `30`, rejecting legacy historical regularization tests (`403 REGULARIZATION_DEADLINE_EXCEEDED`). Changed default to `null` (`Unlimited` unless configured) across backend domain, Web UI, and Mobile Zod schema (`z.number().nullable().optional()`).
4. **Holiday Overtime Zeroing (`hrms-attendance-v2-deep-integration.e2e-spec.ts`)**: `calculateAttendanceOutcomeWithPolicy` assigned `base.overtimeMinutes = approvedOt`, zeroing worked holiday OT (`480+` mins) whenever post-approval (`overtimeRequiresApproval: true`) was active. Updated line 1503 of `attendance-policy.domain.ts` to keep `base.overtimeMinutes = qualifiedRawOt` (zero only when `overtimePreApprovalRequired` lacks pre-approval) while isolating `base.approvedOvertimeMinutes = approvedOt`.
5. **Mobile Inline Style ESLint Warning (`AttendanceHomeScreen.tsx`)**: Moved `{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }` into `styles.breakChipRow` (`0` errors, `0` warnings).

---

## 9. Verification Ledger (All Post-Final-Edit Runs)

### Database & Prisma (`backend/`)
- `npx prisma validate` → **exit 0** (`schema.prisma` valid)
- `DATABASE_URL=.../task_management_hierarchy_test npx prisma migrate deploy` → **exit 0** (`58` migrations applied, including `20270102000000_attendance_policy_engine`)

### Backend Build, Typecheck & Unit Tests (`backend/`)
- `NODE_OPTIONS="--max-old-space-size=4096" npm run typecheck` (`tsc --noEmit`) → **exit 0**
- `NODE_OPTIONS="--max-old-space-size=4096" npm run build` (`nest build`) → **exit 0**
- `NODE_OPTIONS="--max-old-space-size=4096" npx jest test/unit/hr/attendance-calculator.spec.ts test/unit/hr/attendance-policy.domain.spec.ts test/unit/hr/attendance-v3-part01.spec.ts --runInBand` → **3/3 suites, 29/29 PASS** (`0` failed, `0` skipped)

### Backend PostgreSQL 16 E2E Suites (`backend/`, sequential on `task_management_hierarchy_test`)
- `test/e2e/hrms-attendance-deep-integration.e2e-spec.ts` → **PASS (`5/5`)**
- `test/e2e/hrms-attendance-v2-deep-integration.e2e-spec.ts` → **PASS (`4/4`)**
- `test/e2e/attendance-platform-ecosystem.e2e-spec.ts` → **PASS (`4/4`)**
- `test/e2e/attendance-workforce-v2.e2e-spec.ts` → **PASS (`5/5`)**
- `test/e2e/attendance-v3-part01-postgres.e2e-spec.ts` → **PASS (`3/3`)**
- `test/e2e/attendance-v3-part02-postgres.e2e-spec.ts` → **PASS (`6/6`)**
  - Covers default policy auto-initialization in standalone workspace without HRMS, multi-tenant & RBAC isolation (`403`/`404`), overlap conflict rejection & precedence resolution including accountless workers (`userId: null`), break categories + regularization quota/deadline/evidence + time-bounded waivers + `my-allowances`, historical `policyVersionId` immutability + `LOCKED` period skipping + scheduled activation promotion, and zero-side-effect simulation + `GPS+SELFIE` verification + scoped `team-overview`.
- **Combined Attendance/HRMS PG16 E2E Total**: **6/6 suites, 27/27 tests PASS (`0` failed, `0` skipped)**.

### Web Frontend (`web-frontend/`)
- `NODE_OPTIONS="--max-old-space-size=4096" npm run build` (`next build`) → **exit 0** (`112/112` static pages generated; lint + type validation passed)
- `npm run typecheck` (`tsc --noEmit`) → **exit 0** (`0` errors)
- `npm run test` → **42/42 suites, 229/229 PASS** (`0` failed, `0` skipped)

### Mobile Frontend (`mobile-frontend/`)
- `npm run check:api-drift` → **OK** (`generated types match the OpenAPI contract`)
- `npm run check:permissions-drift` → **OK** (`300 permission keys match the backend registry`)
- `npm run typecheck` (`tsc --noEmit`) → **exit 0**
- `npx eslint src/features/attendance src/config/api.ts --ext .ts,.tsx` → **exit 0** (`0` errors, `0` warnings)
- `npm test -- --runInBand` → **PASS (`64` suites passed, `12` suites skipped of `76` total; `1,072` tests passed, `72` skipped of `1,144` total; `0` failures)** (12 skipped suites are environment-gated native/device tests).

---

## 10. Known Gaps & Operational Next Steps

- **Interactive Browser & Device Walkthrough (`ATT-V3-P2-001`)**: Visual layout, keyboard flow, and light/dark contrast across `/attendance/settings`, `/attendance`, `/attendance/corrections`, and native Mobile `AttendanceHomeScreen` / `TeamAttendanceScreen` remain pending live manual QA.
- **Dev DB Migration Sync (`ATT-V3-P2-002`)**: Run `cd backend && npx prisma migrate deploy` on `task_management_dev` before running local dev servers so `20270102000000_attendance_policy_engine` matches the schema (`deploy-backend.sh` handles production VPS safely with pre-migration backups per `AGENTS.md` §4).
- **Deferred Scope**: Shift roster builders, hardware biometric pull-sync connectors, centralized enterprise reporting, and Central Wallet live billing (`DEC-215`) remain outside Part 02 scope.
