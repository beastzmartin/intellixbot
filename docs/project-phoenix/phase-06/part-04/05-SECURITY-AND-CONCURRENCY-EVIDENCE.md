# 05 — Part 6.4 Security Matrix, Concurrency Controls & Verification Evidence

**Date**: 2026-12-16  
**Branch / Base Commit**: `fix/bugs-and-misc-improvements` @ `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–06 working tree)

---

## 1. Security Authorization Matrix Verified in PG16 (`§69`)

| Surface | Denied Case | Verified HTTP / Error | Permitted Case |
| --- | --- | --- | --- |
| HR directory docs (`employees.service.ts`) | Sales-scoped coordinator uploads/deletes Ops employee doc | `403` before storage write (`0` `uploadFile`/`deleteObject` calls) | Upload/list/download/delete Sales & account-less Sales doc (`201`/`200`) |
| HRMS docs (`hrms-documents.service.ts`) | Standard HR manager without `HRMS_DOCUMENTS_CONFIDENTIAL` uploads, versions, or deletes confidential doc | `403 CONFIDENTIAL_DOCUMENTS_FORBIDDEN` (`0` storage calls) | Checker with `HRMS_DOCUMENTS_CONFIDENTIAL` succeeds (`idempotencyKey` dedup verified) |
| File asset route (`files.controller.ts`) | Sales-scoped coordinator downloads Ops employee asset; cross-tenant user accesses asset | `403` / `404` | Sales coordinator presigns account-less Sales employee asset (`200`) |
| Self-service docs (`my-workplace.service.ts`) | Employee lists own docs expecting `HR_ONLY` / confidential HR file | Excluded from `my-workplace/documents` list | Non-confidential `EMPLOYEE_AND_HR` doc remains readable |
| Requisition & Offer (`hrms-recruitment.service.ts`) | Creator/owner self-approve (`403`), Dept Sales coordinator deciding Ops req (`403`), `SEND` before `APPROVE` (`409`), stale hash/CTC (`409`) | Enforced fail-closed across direct & linked workflow | Independent scoped checker approves (`APPROVED`), then `SEND -> SENT -> ACCEPT` |
| Public Careers (`hrms-public-careers.controller.ts`) | Suspended workspace, expired opening, unapproved-req opening (`GET` portal, `GET` detail, `POST` apply) | `404` + orphaned resume deleted on TX abort | Active workspace active public approved opening serialized & accepted |
| Onboarding & Probation (`hrms-onboarding.service.ts`) | Seat limit overrun (`403 HRMS_SEAT_LIMIT_REACHED` rolls back hire), duplicate plan (`409`), owner self-probation review (`403`) | Enforced atomically (no `!isOwner` bypass) | Independent HR confirms probation |
| Offboarding (`hrms-offboarding.service.ts`) | Non-HR initiating another's exit (`403`), Sales HR targeting Ops (`403`), initiator self-approve (`403`), premature revoke/F&F (`409`), pending asset (`409`), sole owner (`403`) | Blocked before membership/history/F&F mutations | Independent checker approves exit, clears asset, runs F&F once & completes exit once |

---

## 2. Concurrency & Failure-Injection Matrix

| Scenario | Mechanism | Observed PG16 Result |
| --- | --- | --- |
| Concurrent HR/HRMS delete | `pg_advisory_xact_lock` + conditional `deletedAt: null` claim | `[200, 404]`; `deleteObject` called exactly **1 time** |
| Upload / version TX failure | Storage compensating `deleteObject` on TX catch | Newly uploaded object deleted; original valid version untouched |
| Concurrent requisition / offer / exit approval | `pg_advisory_xact_lock` + `lockAndReassertAccess` + conditional `updateMany` | `[201, 409]`; single linked `ApprovalRequest` decision & single audit/outbox event |
| Concurrent candidate conversion | `hrms_app_conv` + `hrms_open` + `acquireHierarchyLock` + in-TX `assertEmployeeSeatCapacity` | `[201, 409]`; single `Employee`, single `HrmsOnboardingPlan`, single `vacancyCount` decrement |
| Concurrent exit revocation | `pg_advisory_xact_lock('hrms_offboard_case', caseId)` + conditional status claim | `[201, 409]`; single `HrmsEmploymentHistory` & single audit log |

---

## 3. Command Results (Post-Final-Edit on Isolated `phoenix_p06_part01_test`)

| Command / Suite | Scope & Count | Result |
| --- | --- | --- |
| `prisma validate` | Schema validation (`88` migrations) | **PASS (`exit 0`)** |
| Backend unit sweep (`12` suites) | `128/128` PASS in `10.862s` (`hr-lifecycle-part04.spec.ts` `7/7`, `phoenix-authz-policy`, `hrms-lifecycle`, `hrms`, `hrms-part05-ecosystem`, `my-workplace`, `tenant-iam-security`, `payroll-payslip-identity-part01`, `payroll-maker-checker-part02`, `hr-approval-consistency-part03`, `attendance-part10-domain`, `scheduling-engine.domain`) | **PASS (`exit 0`)** |
| `nest build` (clean `tsconfig.build.tsbuildinfo`) | Full backend TS compilation (`NODE_OPTIONS="--max-old-space-size=4096"`) | **PASS (`exit 0`)** |
| `employee-lifecycle-part04-postgres.e2e-spec.ts` | `6/6` PASS (`9.291s`, `phoenix_p06_part01_test`): `DOC-01..11`, `STORAGE`, `REC-01..12`, `CAREER-01..10`, `ONBOARD-01..06`, `EXIT-01..13`, `CT-01..12`, `§70`, `§71` | **PASS (`exit 0`)** |
| `hr-approval-consistency-part03-postgres.e2e-spec.ts` | `4/4` PASS (`25.576s`, post-final-edit Part 6.3 regression) | **PASS (`exit 0`)** |
| `payroll-maker-checker-part02-postgres.e2e-spec.ts` | `4/4` PASS (`17.623s`, post-final-edit Part 6.2 regression) | **PASS (`exit 0`)** |
| `payroll-payslip-identity-part01-postgres.e2e-spec.ts` | `4/4` PASS (`34.83s`, post-final-edit Part 6.1 regression) | **PASS (`exit 0`)** |
| `payroll-payslip-migration-part01-postgres.e2e-spec.ts` | `1/1` PASS (`6.262s`, post-final-edit disposable migration rehearsal) | **PASS (`exit 0`)** |
| `hrms-ecosystem-postgres.e2e-spec.ts` | `4/4` PASS (`8.18s`) | **PASS (`exit 0`)** |
| `my-workplace-security-postgres.e2e-spec.ts` | `2/2` PASS (`6.612s`) | **PASS (`exit 0`)** |
| `attendance-decimal-part03-postgres.e2e-spec.ts` | `7/7` PASS (`10.89s`) | **PASS (`exit 0`)** |
| `attendance-final-reconciliation-part04-postgres.e2e-spec.ts` | `1/1` PASS (`10.522s`) | **PASS (`exit 0`)** |
| `attendance-hrms-security-postgres.e2e-spec.ts` | `21/21` PASS (`14.601s`; pre-existing `LocationPlatformConfig.google_places_workspace_weekly_limit` `P2022` noted in `afterAll`) | **PASS (`exit 0`)** |
| Web `npm test` | `77/77` suites, `351/351` tests PASS (incl. `phx027-hr-lifecycle.test.ts` `4/4`) | **PASS (`exit 0`)** |
| Web `./node_modules/.bin/tsc --noEmit` | `0` errors in `src/` & `tests/`; `8` pre-existing external `PHX-037` errors | **`0` in `src/`/`tests/`** |
| `phoenix-tenant-isolation-postgres.e2e-spec.ts` | `25/27` PASS (`PHX-005` both cases PASS; `2` pre-existing `PHX-003`/`PHX-004` department analytics totalTasks failures) | **25/27 (PHX-005 2/2 PASS)** |
