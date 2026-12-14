# My Workplace — Employee Self-Service Implementation Report (`DEC-367`)

**Date**: 2026-12-14  
**Branch**: `feat/mobile-app` (uncommitted working tree, not deployed)  
**Decision Reference**: `DEC-367` (extends without relaxing `DEC-337`, `DEC-363`, `DEC-365`, `DEC-366`)

---

## 1. Architectural Separation: My Workplace vs. HRMS Administration

Previously, Intellix.Bot coupled self-service employee endpoints under `/workspaces/:workspaceId/hrms/*` and required `PermissionKey.HRMS_VIEW` plus `memberModuleAccess.hrms !== false` inside `HrmsAccessService`. Meanwhile, `AuthorizationService.isModuleAllowedForActor()` stripped all `hrms.*` permissions from `effectivePermissions` whenever an administrator hid HRMS (`memberModuleAccess.hrms = false`).

To separate **Employee Self-Service (`My Workplace`)** from **HRMS Administration** cleanly without regressing `DEC-337`:

1. **Dual Permission Computation (`AuthorizationService` & `UserContextService`)**:
   - `effectivePermissions` continues to strip `hrms.*` keys when `memberModuleAccess.hrms === false` (so `/hrms/*` administration and sidebar groups stay completely locked without `hrms.view` + module visibility).
   - `selfServicePermissions` / `accessContract.workplacePermissions` preserves authorized self-service permissions (`HRMS_SELF_SERVICE_PERMISSION_KEYS` + new `workplace.*` keys) whenever the underlying workspace module & billing entitlement are enabled, even if `memberModuleAccess.hrms === false` and without requiring `hrms.view`. Guests and external client accounts remain strictly excluded.
   - `resolveMyWorkplaceFeatures()` computes `workplaceAvailable` and a 16-key `features` availability map across `/me/context`, `/me/context/switch-workspace`, `navigation.workplaceAvailable`, and `accessContract.myWorkplace`.

2. **Dedicated Self-Service Guard (`HrmsAccessService.assertWorkplaceSelfServiceAccess`)**:
   - Validates active workspace membership, excludes `PERSONAL`, `GUEST`, and external client accounts, verifies billing entitlements and workspace module availability, applies workspace admin `myWorkplace` configuration toggles, and checks per-feature permissions against `workplacePermissions` — without checking `hrms.view` or `memberModuleAccess.hrms`.
   - `/hrms/*` administrative routes and legacy `/hrms/me/portal` keep their strict `DEC-337` `hrms.view` + `memberModuleAccess.hrms` enforcement.

3. **Workspace Admin Configuration (`GET/PUT /workspaces/:workspaceId/my-workplace/config`)**:
   - Persisted under `WorkspaceSettings.accessPolicy.myWorkplace` (`enabled`, per-feature toggles for all 16 features, `allowProfileSelfEdit`, `requireApprovalForProfileCorrection`).
   - Configurable in Web Workspace Settings (`Modules` tab) and HRMS Settings (`Features` tab) via `MyWorkplaceAdminConfigCard`.

---

## 2. Implemented 16-Feature Self-Service Registry

Every feature is exposed on Backend (`/workspaces/:workspaceId/my-workplace/*`), Web (`/my-workplace`), and Mobile (`MyWorkplaceScreen`) only when implemented, entitled by subscription plan, enabled in workspace settings, and permitted for the signed-in user:

| Feature Key | Capabilities / Permissions Accepted (Own Scope) | Workflow / Endpoints Reused |
|---|---|---|
| `profile` | `workplace.profile.view`, `workplace.profile.edit`, `hrms.view` | `GET/PATCH /my-workplace/profile`, `POST /my-workplace/profile/correction-requests` |
| `attendance` | `attendance.view`, `attendance.create` | `GET /my-workplace/attendance`, `POST /my-workplace/attendance/corrections` |
| `shifts` | `workplace.shifts.view`, `hrms.shifts.view` | `GET /my-workplace/shifts` (own assignments + open shifts) |
| `leave` | `hrms.leave.view`, `hrms.leave.apply`, `leave.view`, `leave.create` | `GET/POST /my-workplace/leave`, `POST /my-workplace/leave/:id/cancel` (reuses `HrmsLeaveService`/`LeaveService`) |
| `holidays` | `workplace.holidays.view`, `workplace.shifts.view`, `hrms.shifts.view`, `hrms.leave.view`, `leave.view` | `GET /my-workplace/holidays` (location/branch/dept/workspace scoped calendars) |
| `payslips` | `hrms.payslips.self`, `hrms.payroll.view` | `GET /my-workplace/payslips`, `/:id`, `/:id/pdf` (via `HrmsPayrollPdfService.generateSelfPayslipPdfForEmployee`), `GET/POST /my-workplace/tax-declarations` |
| `expenses` | `hrms.expenses.apply` | `GET/POST /my-workplace/expenses` (reuses `HrmsExpensesBenefitsService.createExpenseClaim` in forced `OWN` mode) |
| `assets` | `workplace.assets.view`, `hrms.assets.view` | `GET /my-workplace/assets`, `POST /my-workplace/assets/:assignmentId/acknowledge` |
| `documents` | `workplace.documents.view`, `hrms.documents.view` | `GET /my-workplace/documents`, `/:id/download`, `/:id/acknowledge` (`isConfidential: false`, `visibility: 'EMPLOYEE_AND_HR'` only) |
| `policies` | `hrms.policies.view` | `GET /my-workplace/policies`, `POST /my-workplace/policies/:id/acknowledge` (no org-wide ack metrics) |
| `helpdesk` | `hrms.helpdesk.submit`, `hrms.helpdesk.manage` | `GET/POST /my-workplace/helpdesk`, `POST /my-workplace/helpdesk/:id/reply` (filters out `isInternalNote: true`) |
| `grievances` | `hrms.grievances.submit` | `GET/POST /my-workplace/grievances` (`SecretBoxService` encrypted, omits `investigationNotesEncrypted` and anonymous rows from list) |
| `onboarding` | `workplace.onboarding.view`, `hrms.onboarding.view` | `GET /my-workplace/onboarding`, `POST /my-workplace/onboarding/tasks/:id/complete` (`ownerRole === 'EMPLOYEE'` check) |
| `training` | `workplace.learning.view`, `hrms.learning.view` | `GET /my-workplace/training`, `POST /enrollments/:id/progress`, `POST /training/skills` |
| `requests` | `approval.read/submit`, `hrms.workforce.request`, `hrms.leave.*`, `leave.*`, `attendance.*`, `hrms.expenses.apply`, `hrms.helpdesk.submit`, `workplace.profile.edit` | `GET /my-workplace/requests`, `POST /requests/workforce`, `POST /requests/workforce/:id/withdraw` (Unified Request Center aggregating existing approval stages + domain workflows) |
| `reports` | `reports.view_own`, `reports.view` | `GET /my-workplace/reports` (strictly personal task stats, `TimeEntry` hours, and `ReportDefinition` where `ownerId === actorId`) |

---

## 3. Data & Identity Isolation Guarantees

1. **Strict Server-Resolved Identity**: Every My Workplace endpoint derives `actorEmployee` strictly via `resolveActorEmployee(actorId, workspaceId)` from authenticated JWT membership. Unlinked users receive `EMPLOYEE_PROFILE_NOT_LINKED` (`404`) on employee-bound endpoints.
2. **Rejection of Forged Client Identifiers**: All `my-workplace.dto.ts` DTOs run under NestJS `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`, rejecting `employeeId`, `userId`, or `workspaceId` body fields with HTTP `400`, while reused internal service methods (`HrmsLeaveService`, `HrmsShiftsHolidaysService`, `HrmsExpensesBenefitsService`) accept `internalOpts: { workplaceSelfService: true }` forcing `PermissionScope.OWN` and ignoring body employee overrides.
3. **Confidential Field Redaction**:
   - Profile queries omit confidential bank/national IDs and internal HR notes; `allowProfileSelfEdit` updates only whitelisted contact/personal fields (`phoneNumber`, `alternatePhone`, `personalEmail`, `workLocation`, safe `personalInfo` keys, `emergencyContacts`, `qualifications`).
   - Document listing and downloads enforce `{ employeeId: me.id, isConfidential: false, visibility: 'EMPLOYEE_AND_HR', deletedAt: null }`.
   - Helpdesk ticket serialization filters out `isInternalNote === true`.
   - Grievance queries exclude `investigationNotesEncrypted` and `isAnonymous: true` records.
   - Company policy queries return only published policies and the actor's own acknowledgment status.

---

## 4. Product Decisions Requiring Owner Approval (Role Templates Preserved)

Per architectural policy, **existing `MEMBER` and `PROJECT_MANAGER` system role permission lists in `backend/src/modules/rbac/constants/permissions.constant.ts` were NOT silently modified**. Instead, 8 granular `WORKPLACE_*` permission keys were registered in `PERMISSIONS_CATALOG` with `PermissionScope.OWN` default scoping.

Owner approval is explicitly requested on which self-service defaults (if any) should be added to workspace system roles:

1. **Proposed `PROJECT_MANAGER` Baseline Self-Service Grants** (recommended):
   - Safe personal self-service set: `workplace.profile.view`, `workplace.profile.edit`, `workplace.shifts.view`, `workplace.holidays.view`, `workplace.assets.view`, `workplace.documents.view`, `workplace.onboarding.view`, `workplace.learning.view`, `hrms.policies.view`, `hrms.helpdesk.submit`, `hrms.grievances.submit`, `hrms.workforce.request`.
   - Optional payroll/expense grants depending on company policy: `hrms.payslips.self`, `hrms.expenses.apply`, `hrms.leave.view`, `hrms.leave.apply`.
2. **Proposed `MEMBER` Opt-In vs. Default Policy**:
   - Option A (Current implemented default): Keep `MEMBER` restricted to `attendance.*`, `leave.*`, `approval.*`, `reports.view_own`; workspace admins selectively grant `workplace.*` / `hrms.payslips.self` / etc. via custom roles or member permission overrides AND control availability via My Workplace settings.
   - Option B (Full Employee Self-Service Default): Grant non-payroll `workplace.*` keys + `hrms.payslips.self` + `hrms.helpdesk.submit` + `hrms.grievances.submit` + `hrms.policies.view` to `MEMBER` via explicit migration/seed bump.

Until the Owner approves Option B, workspace administrators can immediately grant any combination via Role Editor or Member Permission Overrides, and custom roles / explicit DENY overrides continue to take strict precedence.

---

## 5. Modified & Created Files

- **Backend**:
  - Added: `backend/src/modules/rbac/constants/my-workplace.constant.ts`, `backend/src/modules/hrms/dto/my-workplace.dto.ts`, `backend/src/modules/hrms/services/my-workplace.service.ts`, `backend/src/modules/hrms/controllers/my-workplace.controller.ts`, `backend/test/unit/my-workplace.spec.ts`, `backend/test/e2e/my-workplace-security-postgres.e2e-spec.ts`
  - Modified: `backend/src/modules/rbac/constants/permissions.constant.ts`, `backend/src/modules/rbac/services/authorization.service.ts`, `backend/src/modules/saas/core/entitlements.service.ts`, `backend/src/modules/workspaces/services/workspaces.service.ts`, `backend/src/modules/user-context/constants/navigation-registry.constant.ts`, `backend/src/modules/user-context/services/user-context.service.ts`, `backend/src/modules/hrms/hrms.module.ts`, `backend/src/modules/hrms/services/{hrms-access,hrms-payroll-pdf,hrms-leave,hrms-shifts-holidays,hrms-expenses-benefits,hrms-self-service}.service.ts`, plus pre-existing compilation fix in `backend/src/modules/dashboards/services/dashboards.service.ts`.
- **Web Frontend**:
  - Added: `web-frontend/src/lib/workspace/my-workplace-access.ts`, `web-frontend/src/lib/api/my-workplace.api.ts`, `web-frontend/src/app/my-workplace/page.tsx`, `web-frontend/src/components/workplace/{MyWorkplaceOverview,MyWorkplaceProfilePanel,MyWorkplaceTimeLeavePanel,MyWorkplacePayBenefitsPanel,MyWorkplaceRecordsSupportPanel,MyWorkplaceRequestsPanel,MyWorkplaceAdminConfigCard}.tsx`, `web-frontend/tests/unit/my-workplace.test.ts`
  - Modified: `web-frontend/src/lib/api/workspaces.api.ts`, `web-frontend/src/lib/workspace/{route-access,WorkspaceContext}.ts*`, `web-frontend/src/lib/module/ModuleContext.tsx`, `web-frontend/src/lib/navigation/{navigation-fallback,command-palette}.ts`, `web-frontend/src/components/layout/{Sidebar,MobileNav,RouteAccessGate,CommandPalette}.tsx`, `web-frontend/src/app/{settings,hrms/settings}/page.tsx`.
- **Mobile Frontend**:
  - Added: `mobile-frontend/src/features/workplace/api.ts`, `mobile-frontend/src/features/workplace/screens/{MyWorkplaceScreen,MyWorkplaceSectionViews}.tsx`, `mobile-frontend/tests/unit/my-workplace-capabilities.test.ts`
  - Synced: `mobile-frontend/src/access/permissionKeys.generated.ts` (314 permission keys)
  - Modified: `mobile-frontend/src/config/api.ts`, `mobile-frontend/src/api/responses.ts`, `mobile-frontend/src/features/workspaces/{types,contextStore,moreHub,screens/WorkspaceHomeScreen}.ts*`, `mobile-frontend/src/access/capabilities.ts`, `mobile-frontend/src/navigation/{types,targetRoutes,navigationRecovery,TenantNavigator}.ts*`, `mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`.

---

## 6. Verification Summary

- **Backend TypeScript**: `cd backend && NODE_OPTIONS="--max-old-space-size=3200" npx tsc -p tsconfig.build.json --noEmit` -> **0 errors** (ran post-final edit).
- **Backend Unit Tests**:
  - Post-final edit batch (`test/unit/my-workplace.spec.ts`, `test/unit/dashboards-authorization.unit.spec.ts`, `test/unit/member-hrms-hidden.spec.ts`) -> **3/3 suites, 24/24 tests PASS**.
  - Earlier baseline (`test/unit/module-switch-rbac-hardening.spec.ts` + `member-hrms-hidden.spec.ts`) -> **2/2 suites, 24/24 tests PASS** (prior to final `user-context.service.ts` / `dashboards.service.ts` edits).
- **Backend PostgreSQL 16 HTTP E2E Tests**:
  - `test/e2e/my-workplace-security-postgres.e2e-spec.ts` -> **1/1 suite, 2/2 tests PASS** (post-final edit: `PROJECT_MANAGER` with `memberModuleAccess.hrms=false` & self-service grants accesses `My Workplace` via `switch-workspace` + `/my-workplace/*` while `/hrms/*` returns `403`, blocks peer payslips/confidential docs/forged `employeeId`/disabled features/cross-tenant/guest, redacts internal helpdesk notes and grievance investigation notes).
  - `test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts` -> **4/5 PASS**, 1 pre-existing known assertion at line `202` (`SEC-E2E-DEC337` expecting `200` on `/hrms/me/portal` for `MEMBER`).
- **Web Frontend**:
  - `cd web-frontend && NODE_OPTIONS="--max-old-space-size=1536" npx tsc --noEmit` -> **0 errors**.
  - `cd web-frontend && npm test` -> **67/67 suites, 304/304 tests PASS** (including `tests/unit/my-workplace.test.ts` and `tests/unit/web-authorization-ux.test.ts`).
- **Mobile Frontend**:
  - `cd mobile-frontend && node ./scripts/sync-permissions.js --check` -> **OK: 314 permission keys match the backend registry**.
  - `cd mobile-frontend && npm run typecheck` -> **0 errors**.
  - `npx eslint --quiet` across all modified/new mobile files -> **0 errors, 0 warnings**.
  - `npx jest tests/unit/my-workplace-capabilities.test.ts tests/unit/member-hrms-hidden.test.ts tests/unit/capabilities.test.ts tests/unit/security/mobile-rbac-navigation-hardening.test.ts --runInBand` -> **4/4 suites, 41/41 tests PASS**.
  - Note: Existing `tests/unit/more-hub/more-hub-model.test.ts:300` tab-title regex check in untouched `TenantNavigator` tab config fails as a pre-existing mismatch unrelated to `MyWorkplace`.
- **Not yet run interactively**: Live multi-role browser and physical mobile device walkthrough; OpenAPI JSON export (`npm run openapi:export`) & mobile API codegen (`npm run generate:api`).
