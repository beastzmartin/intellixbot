# 06 — Project Phoenix Phase 06 Part 4 Completion Report (`PHX-005` & `PHX-027`)

**Date**: 2026-12-16  
**Branch**: `fix/bugs-and-misc-improvements` (`2401b668e0d5ab87bdb42fe768022da41224a278` + preserved uncommitted Phase 02–06 & Groq Parts 01–03 working tree)  
**Canonical Findings**:
- `PHX-005` (**P1 High**, severity preserved) → **`VERIFIED_FIXED`** (`7` independent evidence components verified)
- `PHX-027` (**P1 High**, severity preserved) → **`VERIFIED_FIXED`** (`10` independent evidence components verified)

---

## 1. Files Modified & Added (Part 6.4)

| File | Change Summary |
| --- | --- |
| [`employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/employees.service.ts), [`hr.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/controllers/hr.controller.ts) | `resolveEmployeeForDocuments` (`deletedAt: null` + mock fallback), pre-storage scope/empty validation, `idempotencyKey` upload dedup under advisory lock, rollback cleanup if audit fails, atomic `deletedAt` conditional claim |
| [`files.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations/files.controller.ts) | Switched `authorizeEmployeeDocumentAsset` to `resolveVisibleEmployeeIds` covering both account-linked and account-less employees consistently |
| [`hrms-documents.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-documents.service.ts), [`hrms.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms.controller.ts), [`hrms.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms.dto.ts) | `HRMS_DOCUMENTS_CONFIDENTIAL` enforcement on confidential uploads/versions/deletes/templates/acks, `idempotencyKey` upload dedup, single-TX upload + version + `logInTx`, replacement object withdrawal preserving prior version on DB failure, concurrent-safe conditional soft-delete |
| [`hr-lifecycle-consistency.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-lifecycle-consistency.ts) | New pure lifecycle domain helper: requisition/offer/offboarding state machines, SHA-256 review hashes, public careers active workspace & opening eligibility predicates + serializer, person-level Maker-Checker/CoI helper |
| [`hr-approval-consistency.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-approval-consistency.ts) | Expanded `HrApprovalEntityType` with `HRMS_JOB_REQUISITION`, `HRMS_CANDIDATE_OFFER`, `HRMS_OFFBOARDING`, `HRMS_PROBATION_REVIEW` |
| [`hrms-access.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-access.service.ts), [`hrms-employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-employees.service.ts) | Added TX-aware `assertEmployeeSeatCapacity(..., tx)` + `createEmployeeInTx` and scoped `archiveEmployee` preserving historical financial/audit records |
| [`hrms-recruitment.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-recruitment.service.ts), [`hrms-public-careers.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms-public-careers.controller.ts), [`hrms-workforce-coordinator.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-workforce-coordinator.service.ts), [`hrms-lifecycle.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-lifecycle.dto.ts) | Hardened requisitions/offers (removed swallowed `catch {}`, enforced state machines, department scope, person SoD, `decideLinkedApproval`, reviewed hashes, TX locking); unified Public Careers portal/detail/apply eligibility under `FOR SHARE` / `FOR UPDATE` + resume cleanup; atomic `convertCandidateToEmployee` (`OFFER_NOT_ACCEPTED` guard, `vacancyCount` guard, single TX hire + onboarding); added `GET /public/careers/:workspaceSlug/jobs/:openingId` |
| [`hrms-onboarding.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-onboarding.service.ts), [`hrms-offboarding.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-offboarding.service.ts) | Added `startOnboardingPlanInTx`, duplicate plan guard, removed `!auth.isOwner` probation bypass, transactional probation submission/reconciliation; added scoped `initiateCase`, SoD/CoI/state-machine/linked-approval `decideExit`, premature `revokeAccessAndCompleteExit` & `initiateFullAndFinalPayroll` blocking, concurrent exit serialization |
| Web UI ([`hrms-lifecycle.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms-lifecycle.api.ts), [`recruitment/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/recruitment/page.tsx), [`offboarding/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/offboarding/page.tsx), [`documents/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/documents/page.tsx)) | Self-approval button hiding, strict offer/exit action buttons, `getPublicJobDetail`, error capture, per-upload `idempotencyKey` |
| Tests ([`hr-lifecycle-part04.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hrms/hr-lifecycle-part04.spec.ts), [`employee-lifecycle-part04-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/employee-lifecycle-part04-postgres.e2e-spec.ts), [`phx027-hr-lifecycle.test.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/tests/unit/phx027-hr-lifecycle.test.ts)) | Unit + real PG16 E2E (`6/6`) + Web UI contract tests (`4/4`) |

---

## 2. Independent Evidence Components (§78)

### `PHX-005` (`VERIFIED_FIXED`)
1. `employee_scope_upload_and_delete` — `VERIFIED_FIXED`
2. `cross_route_hr_hrms_doc_parity` — `VERIFIED_FIXED`
3. `employee_document_relationship_binding` — `VERIFIED_FIXED`
4. `confidential_and_self_service_isolation` — `VERIFIED_FIXED`
5. `storage_write_ordering_and_rollback` — `VERIFIED_FIXED`
6. `replacement_valid_file_preservation` — `VERIFIED_FIXED`
7. `concurrent_doc_delete_and_retry_safety` — `VERIFIED_FIXED`

### `PHX-027` (`VERIFIED_FIXED`)
1. `recruitment_requisition_lifecycle_and_sod` — `VERIFIED_FIXED`
2. `offer_lifecycle_and_maker_checker` — `VERIFIED_FIXED`
3. `department_scope_on_hiring_decisions` — `VERIFIED_FIXED`
4. `public_careers_active_workspace_eligibility` — `VERIFIED_FIXED`
5. `public_job_detail_and_apply_parity` — `VERIFIED_FIXED`
6. `atomic_onboarding_conversion_and_seat_lock` — `VERIFIED_FIXED`
7. `probation_review_no_owner_bypass` — `VERIFIED_FIXED`
8. `offboarding_initiation_and_exit_scope` — `VERIFIED_FIXED`
9. `exit_approval_and_premature_revocation_guard` — `VERIFIED_FIXED`
10. `historical_financial_record_preservation` — `VERIFIED_FIXED`

---

## 3. Out-of-Scope & Unresolved Boundaries

- `PHX-033` (Database `onDelete: Cascade` schema refactor & 787 unindexed FK columns) remains explicitly **OPEN / PARTIAL** for its dedicated archival/index phase.
- `PHX-028` Facet 2 (`LocationRetentionService` orphan `LocationPoint` cleanup), `PHX-011`, and Maps/Field-Tracking belong to **Phase 07** (not started).
- `PHX-037` (Web Next 14 vs 16 dependency skew & `@opennextjs/cloudflare` missing locally) remains **OPEN** (`0` TS errors inside `src/`/`tests/`).
- No git commits, pushes, deployments, or production migrations executed.
