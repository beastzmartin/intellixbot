# 25 — AI Coding Agent Remediation Prompt Pack

> **Usage Rules (§34)**: Do **NOT** execute these prompts during this read-only audit. Execute sequentially by phase order (`Phase 1` -> `Phase 14`). Every prompt adheres to `AGENTS.md` (zero live DB data loss, no `PROPOSED` native SDK installation without owner sign-off, RFC 7807 error envelopes, strict TypeScript, and mandatory regression tests).

---

## Phase 1: Critical Backend Security & P0 Payroll Blockers
- **Issue IDs**: `PHX-001`, `PHX-002`, `PHX-003`, `PHX-004`, `PHX-012`, `PHX-020`, `PHX-021`, `PHX-024`, `PHX-025`, `PHX-026`
- **Relevant Files**:
  - `backend/src/modules/tasks/tasks.service.ts` (`1099-1237, 3620-3669, 4441-4625, 5649-5785`)
  - `backend/src/modules/tasks/helpers/task-read-policy.helper.ts` (`234-240, 264-305`)
  - `backend/src/modules/departments/departments.service.ts` (`1223-1365`)
  - `backend/src/modules/workload/workload.service.ts` (`28-56, 183-217`)
  - `backend/src/config/app.config.ts` (`17`), `backend/src/app.module.ts` (`79`), `backend/src/config/env.validation.ts` (`60`), `backend/.env.example` (`18`)
  - `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts` (`2032, 2421-2466, 2524-2591, 2612-2705`)
  - `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts` (`348-440, 606-738`)
  - `backend/src/modules/hrms/services/hrms-performance.service.ts` (`664-682`)
- **Prompt**:
  1. In `TasksService.duplicateTask`, verify `targetTaskListId` belongs to the caller's `workspaceId` and authorized target project (`PHX-001`), enforce `approvalGate.created`/`assign`, preserve mandatory proof flags, and wrap creation holds in `tasks.service.ts` inside an ACID `$transaction` (`PHX-020`).
  2. In `task-read-policy.helper.ts`, always load/evaluate ancestor `parentTaskId` project visibility on direct subtask lookups (`PHX-002`).
  3. In `TasksService.updateTask`, separate compliance fields (`requiresCompletionProof`, `completionEvidenceRules`, `requiresLocationVerification`, `requiresClientApproval`) from general `TASK_UPDATE` and reject relaxation unless the actor holds non-assignee manager/governance authorization (`PHX-021`).
  4. Intersect `DepartmentsService.getDepartmentTasks`/`getDepartmentReports` (`PHX-003`) and `WorkloadService` (`PHX-004`) with `task-read-policy` project visibility filters.
  5. Convert `@nestjs/throttler` TTL defaults/validation across `app.config.ts`, `env.validation.ts`, and `.env.example` to `60000` milliseconds (`PHX-012`).
  6. In `HrmsPayrollRunsService.finalizeRun`, include `run.runNumber` in `payslipNumber` (`PS-${periodKey}-R${run.runNumber}-${employeeCode}`) to eliminate `P2002` collisions (`PHX-024`), enforce dedicated checker approval + `createdById !== actorUserId` + employee exclusion on `decideRetroAdjustment`, `reverseRetroAdjustment`, and two-step approval on `reverseRun` (`PHX-025`).
  7. In `hrms-expenses-benefits.service.ts` and `hrms-performance.service.ts`, remove error swallowing around workflow submissions, enforce atomic `PENDING` row claim in approvals, and route all decisions exclusively through `decideLinkedApproval` (`PHX-026`).
- **Acceptance Criteria & Regression Tests**: Multi-tenant integration tests for cross-workspace `duplicateTask` `403/404`, direct subtask ID private project `403`, dept/workload filtering of `PRIVATE` tasks, throttle blocking above configured per-minute quota, assignee `403` disabling proof rules, two payroll runs finalizing in same `periodKey` without `P2002`, retro SoD `403`, and concurrent double-approve expense test resulting in exactly 1 approval.

---

## Phase 2: Multi-Tenant Isolation, RBAC & Auth Hardening
- **Issue IDs**: `PHX-007`, `PHX-008`, `PHX-013`, `PHX-014`, `PHX-016`, `PHX-017`
- **Relevant Files**: `productivity-views.service.ts:570-580,672-685`, `activity-feed.service.ts:952-1023,1055`, `roles.service.ts:116-128,202-216,669-702,744-756`, `authorization.service.ts:1388-1420`, `restricted-scope.service.ts:4,29-42`, `organizations.service.ts:543-860`, `invitations.service.ts:1788-1808,1849,1913-1956`, `challenge.service.ts:260-276`, `google-oauth.service.ts:267-269`
- **Prompt**: Add `EXTERNAL_CLIENT` to `restricted-scope.service.ts`; require explicit permission for role reset (`roles.service.ts`), enforce `actorRank === 0` hierarchy checks cleanly, gate org delegation strictly by scope, evict organization permission caches across `RolesService`/`OrganizationsService` updates, validate suspended org checks & block active-invite role overwrites in `InvitationsService`, add strict permission check + drop unnecessary PII + escape leading CSV formula characters (`=+\-@\t\r`) in `exportActivity`, filter `projectId: null` and internal attachments out of external/restricted `searchWorkspace`, lock OTP resend atomically in `ChallengeService`, and mandate verified Google OAuth `nonce`.
- **Acceptance Criteria & Regression Tests**: RBAC matrix integration suite covering `EXTERNAL_CLIENT`, rank-0 custom role safety, org cache invalidation timing, CSV formula injection cell assertions, search isolation tests, and parallel OTP resend race test.

---

## Phase 3: Database Integrity (Safe Online Migration)
- **Issue IDs**: `PHX-033`
- **Relevant Files**: `backend/prisma/schema.prisma`, new forward-only SQL migration under `backend/prisma/migrations/`
- **Constraints**: **NEVER** run `migrate reset`, `db push --force-reset`, or drop tables/columns containing user data (`AGENTS.md` §4). Deploy via `prisma migrate deploy` only.
- **Prompt**: Change `onDelete: Cascade` to `onDelete: Restrict` on financial/audit relations (`HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, `ApprovalAuditLog`) and generate forward-only non-destructive indexes (`Task(workspaceId, projectId, statusId)`, `ProjectMember(userId, projectId)`, `WorkspaceMembership(roleId)`, `LocationPoint(workspaceId, recordedAt)` plus prioritized FK gaps from the `787` unindexed FK scan).
- **Acceptance Criteria & Regression Tests**: `npx prisma validate` exits 0; PostgreSQL test proving physical deletion of Workspace/Employee with financial records fails cleanly; `EXPLAIN` plan confirms index scan on hot task/location lookups.

---

## Phase 4: Tasks, Projects, Checklists & Approvals
- **Issue IDs**: `PHX-006`, `PHX-009`, `PHX-010`, `PHX-019`, `PHX-022`, `PHX-023`
- **Relevant Files**: `tasks.service.ts`, `task-settings.service.ts`, `time-tracking.service.ts`, `task-unified.service.ts`, `project-access.service.ts`, `client-portal.service.ts`, `checklists.service.ts`
- **Prompt**: Validate every FK (`statusId`, `listId`, etc.) against caller `workspaceId` in `TasksService` & `TaskSettingsService`; enforce task visibility + post-approval immutability in `TimeTrackingService`; restrict `PERSONAL` template deletion to `createdById`; unify `RESTRICTED` list/detail predicate & make `createdBy` non-permanent in `ProjectAccessService`; atomically guard `PENDING` status in `ClientPortalService.decideApproval`; enforce assignee ownership in `ChecklistsService.submitItemProof` regardless of `!requiresApproval` and filter `listReviewQueue` by `teamReportUserSet`.
- **Acceptance Criteria & Regression Tests**: Integration tests covering foreign relation FKs, post-approval time-entry `409`, personal template `403`, removed creator revocation, client sign-off replay `409`, and checklist team scope.

---

## Phase 5: Attendance Precision & Location Retention
- **Issue IDs**: `PHX-028`
- **Relevant Files**: `backend/prisma/schema.prisma`, `backend/src/modules/location-intelligence/services/location-retention.service.ts`
- **Constraints**: Non-destructive `ALTER COLUMN ... TYPE NUMERIC(...) USING col::numeric` migration preserving all stored attendance & leave values (`AGENTS.md` §4).
- **Prompt**: Migrate the `16` Attendance/HRMS `Float` allowance, balance, and payable-unit columns (`AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, `HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsLeaveLedger.balanceAfter`, `HrmsPayrollRetroAdjustment.deltaPayableDays`) to fixed `Decimal`, and update `LocationRetentionService` (`69`) to discover workspaces with aged `LocationPoint` records even when `LocationTrackerState` is absent.
- **Acceptance Criteria & Regression Tests**: Non-destructive migration test against seeded sample rows; unit & retention tests confirming zero orphan GPS points past retention window and exact decimal math.

---

## Phase 6: HRMS Documents, Recruitment & Offboarding
- **Issue IDs**: `PHX-005`, `PHX-027`
- **Relevant Files**: `hr/services/employees.service.ts`, `hrms-recruitment.service.ts`, `hrms-offboarding.service.ts`
- **Prompt**: Enforce `getVisibleEmployeeIdsForScope` in `EmployeesService.uploadEmployeeDocument`/`deleteEmployeeDocument`; gate `getPublicCareersPortal`/`submitPublicApplication` on `workspace.status === 'ACTIVE'`; enforce state transitions, maker-checker prohibition, `decideLinkedApproval`, and exit visibility scope in `decideRequisition`, `actOnOffer`, and `decideExit`.
- **Acceptance Criteria & Regression Tests**: Cross-dept doc write `403`, suspended-workspace careers `404`, and SoD / state-machine rejection tests for requisitions, offers, and employee exits.

---

## Phase 7: AI Billing Precision & WhatsApp Consolidation
- **Issue IDs**: `PHX-029`, `PHX-031` (AI scope)
- **Relevant Files**: `whatsapp-cloud.service.ts:776-778`, `whatsapp-identity.service.ts`, 3 WhatsApp webhook controllers, `ai-billing.service.ts:813`, `platform-ai-control.controller.ts:399`
- **Prompt**: Replace `endsWith: from.slice(-10)` in `WhatsappCloudService.applyInbound` with `WhatsappIdentityService` normalized full-E.164 resolution; consolidate the 3 fragmented WhatsApp webhook controllers cleanly without breaking Meta/webhook signature routes; convert AI nano-dollar USD inputs via `Prisma.Decimal` / SQL `NUMERIC` instead of `::float8` and JS `* 1e9`.
- **Acceptance Criteria & Regression Tests**: International suffix collision test (`+1` vs `+91` trailing 10 digits) proving isolated opt-out; nanodollar boundary tests (`0.01`, `19.995`).

---

## Phase 8: Automations Runtime Gating & SSRF Hardening
- **Issue IDs**: `PHX-030`, `PHX-031` (Automation scope)
- **Relevant Files**: `automation-runtime.service.ts:208-305`, `net-guard.ts:160-176`, `mcp-server` controller/module
- **Prompt**: Verify active workspace module/subscription enablement inside `AutomationRuntimeService` prior to rule evaluation/execution; pin the validated public IP in `guardedFetch` dispatcher/connect options (re-validating redirects manually) to close DNS-rebinding TOCTOU; constrain `McpServerController` CORS origins explicitly.
- **Acceptance Criteria & Regression Tests**: Integration test verifying disabled-module automation rules skip cleanly; two-phase mock DNS test proving SSRF IP rebinding failure; CORS header check.

---

## Phase 9: Billing & Subscription Seat Enforcement
- **Issue IDs**: `PHX-015`
- **Relevant Files**: `backend/src/modules/workspaces/workspaces.service.ts:2532-2540,3049-3163`, `subscription.service.ts`
- **Prompt**: Route `reactivateMember` (including from `SUSPENDED`) and `convertGuestToMember` through transactional `SubscriptionService` seat-quota verification + owner hierarchy & role-override hardening.
- **Acceptance Criteria & Regression Tests**: Capped-seat concurrency integration test proving `reactivateMember` and `convertGuestToMember` reject additions exceeding `maxSeats` and block guest promotion to owner/admin overrides by unauthorized actors.

---

## Phase 10: Web Functional Repair, `401` Fix & TypeScript Cleanliness
- **Issue IDs**: `PHX-035`, `PHX-037`
- **Relevant Files**: `web-frontend/src/components/attendance/operations/{AdjustmentLedgerPanel.tsx:51,ImportWizardPanel.tsx:161}`, `web-frontend/src/lib/{api/client.ts,api-client.ts}`, `web-frontend/package.json`, `open-next.config.ts`, `.next*` / `private/` typegen artifacts
- **Prompt**: Replace `localStorage.getItem('token')` downloads with authenticated blob fetch via `lib/api/client.ts` in-memory token + refresh flow; align `web-frontend` dependencies/OpenNext adapter per owner platform decision, purge stale `.next-location-qa`/`.next-notif-qa`/`private/tmp` typegen pollution, remove dead `src/lib/api-client.ts`, and replace `alert()` in `TaskDetailDrawer.tsx`.
- **Acceptance Criteria & Regression Tests**: `cd web-frontend && npx tsc --noEmit` exits `0` (`0` errors) and `npm test` remains `100%` passing; automated unit test confirms authenticated CSV download header uses in-memory token.

---

## Phase 11: Mobile Native Completion & Hardware QA
- **Issue IDs**: `PHX-036`, `PHX-038` (Mobile ESLint scope)
- **Relevant Files**: `AtmpPushModule.kt`, `AtmpQrScannerModule.kt`, `AtmpPlatformModules.swift`, `push-transport.service.ts`, `AttendanceHomeScreen.tsx:66`, `attendance-security.test.ts:4`
- **Constraints**: Obtain **explicit owner approval** before adding `PROPOSED` native Firebase/MLKit/CameraX libraries (`AGENTS.md` §3).
- **Prompt**: Fix both `import/order` ESLint errors; integrate owner-approved native FCM (Android & iOS) or backend APNs HTTP/2 dispatch so `AtmpPlatformModules.swift` push tokens match backend transport; integrate CameraX/ML Kit QR scanning in `AtmpQrScannerModule.kt`; execute signed physical Android/iOS builds verifying background GPS, QR, push, and offline sync.
- **Acceptance Criteria & Regression Tests**: `npx eslint src tests` exits `0` (`0` errors); green Android `.apk`/`.aab` & iOS `.ipa` builds; signed hardware test protocol report passes.

---

## Phase 12: UI/UX Simplification, RFC 7807 & Parity Cleanup
- **Issue IDs**: `PHX-037` (architecture cleanup), `PHX-038`, `PHX-039`
- **Relevant Files**: `http-exception.filter.ts`, `featureParityRegistry.ts:331-335`, `navigation-fallback.ts`, `TaskDetailDrawer.tsx`, `reports.service.ts:524-537,571-596`, `analytics` vs `reports`
- **Prompt**: Standardize all API errors into RFC 7807 Problem Details (`AUD-10`); remove non-existent Slack claim from `featureParityRegistry.ts`; group `navigation-fallback.ts` into progressive persona tiers; modularize `TaskDetailDrawer.tsx`; check `visibility !== 'PRIVATE'` (and revoke share tokens) in `ReportsService.getSharedReportByToken`.
- **Acceptance Criteria & Regression Tests**: Schema/integration assertions on Problem Details across `400`/`401`/`403`/`404`/`409`/`429`; unit test verifying private report share tokens fail with `403/404`.

---

## Phase 13: Performance, Redis Resilience, Fail-Closed `NODE_ENV` & Multi-Target CI
- **Issue IDs**: `PHX-011`, `PHX-018`, `PHX-032`, `PHX-034`
- **Relevant Files**: `env.validation.ts:25,428-470`, `secret-box.service.ts`, `net-guard.ts`, `platform-admin.guard.ts`, `redis.service.ts:28-33`, `location-google.service.ts:157-163`, `Dockerfile:62`, `deploy-backend.sh`, `.github/workflows/`
- **Prompt**: Partition Google Maps quota by `workspaceId`; require explicit `NODE_ENV` without insecure `'development'` fallback defaults; replace 3-retry quit in `RedisService` with bounded backoff retries; point `Dockerfile` `HEALTHCHECK` & deploy verify to `/api/v1/health/ready`; add image-tag auto-rollback to `deploy-backend.sh`; build full CI workflow testing Backend (with Postgres + Redis containers & `prisma migrate deploy`), Web (`tsc` + tests), and Mobile (`eslint` + `typecheck` + tests).
- **Acceptance Criteria & Regression Tests**: Multi-service GitHub Actions workflow runs green across all 3 apps; container flips unhealthy when DB/Redis stopped and reconnects cleanly when Redis resumes.

---

## Phase 14: Full-Stack Validation, Un-Skipping Skipped Tests & Enterprise Load Sign-Off
- **Issue IDs**: Cross-cutting pre-release gate
- **Relevant Files**: `mobile-frontend/tests/` (`12` skipped suites / `72` tests), `backend/test/`, synthetic load test suite
- **Prompt**: Un-skip or resolve all `12` skipped mobile Jest suites (`72` tests), add full Web & Mobile E2E smoke workflows against containerized staging, run synthetic multi-tenant `k6` load benchmarks (100 -> 10,000 orgs profile) against indexed PostgreSQL, and re-run the entire Project Phoenix regression matrix before promoting release verdict from `NO-GO` to `GO`.
- **Acceptance Criteria & Regression Tests**: 0 skipped CI suites, 0 TS/ESLint errors across Backend/Web/Mobile, signed hardware QA sign-off, and reproducible load benchmark artifacts.
