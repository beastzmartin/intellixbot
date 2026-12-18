# 02 — Employee Document Storage Lifecycle, Failure Recovery & Concurrency (`STORAGE-01..09`)

**Date**: 2026-12-16  
**Modules**: [`employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/employees.service.ts), [`hrms-documents.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-documents.service.ts), [`hr.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/controllers/hr.controller.ts), [`hrms.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms.controller.ts), [`hrms-recruitment.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-recruitment.service.ts) (`createApplicationInternal`)

---

## 1. Storage vs PostgreSQL Transaction Ordering

Object storage writes cannot participate directly in PostgreSQL two-phase commit. Every document write path in Part 6.4 implements compensating withdrawal and advisory-locked metadata serialization:

| Operation | Ordering & Failure Boundary | Concurrent Serialization |
| --- | --- | --- |
| **New HR Document (`EmployeesService.uploadEmployeeDocument`)** | Authorize employee scope & validate non-empty buffer first -> optional `idempotencyKey` dedup lookup -> `PlatformStorageService.uploadFile` -> atomic metadata + audit insert; if DB/audit fails, `deleteObject` withdraws newly stored object and omits success audit | `pg_advisory_xact_lock` on `('hr_emp_doc_up', ws:emp:idem)` for idempotent upload retries |
| **New HRMS Document (`HrmsDocumentsService.uploadDocument`)** | Authorize `HRMS_DOCUMENTS_MANAGE` + scope + `HRMS_DOCUMENTS_CONFIDENTIAL` -> check `idempotencyKey` (same key + different title/category/SHA-256 -> `409 IDEMPOTENCY_KEY_CONFLICT`) -> `uploadFile` -> single `$transaction` (`HrmsEmployeeDocument` + `HrmsDocumentVersion` v1 + `HrmsAuditService.logInTx`); if TX throws, `withdraw` calls `deleteObject` | `pg_advisory_xact_lock` on `('hrms_doc_up', ws:emp:idem)`; distinct documents without `idempotencyKey` or with distinct keys remain independently allowed |
| **Document Version Replacement (`uploadNewVersion`)** | Upload replacement object first -> TX acquires `('hrms_doc', ws:docId)`, verifies `deletedAt: null`, inserts `v(N+1)`, updates `currentVersion` & `currentAssetId`, logs audit in TX. If TX fails, `withdraw` deletes ONLY the newly uploaded replacement object; prior valid `currentAssetId` and prior versions stay intact | `pg_advisory_xact_lock` serializes concurrent versioning & deletion |
| **Document Deletion (`deleteDocument` / `deleteEmployeeDocument`)** | Authorize before storage touch -> TX acquires advisory lock, atomically claims `deletedAt: null` (`count === 1`, second concurrent caller gets `404`), writes `HrmsAuditService.logInTx`, then executes storage cleanup outside row lock (no lock hold / deadlock on `StoredFileAsset`) | Concurrent double-delete issues at most **1** `deleteObject` call and **1** audit record |
| **Public Application Resume Upload (`createApplicationInternal`)** | Pre-flight eligibility check -> private resume upload (`HRMS_CANDIDATE_RESUME`) -> TX with `FOR SHARE` on `workspaces` + `FOR UPDATE` on `hrms_job_openings` -> if TX aborts (suspended portal, closed job, duplicate application), `deleteObject` removes the orphaned resume object | Row locks serialize late applications against workspace suspension or opening closure |

---

## 2. Residual Operational Boundary

- Previously minted expiring presigned URLs remain valid until their short TTL expires unless storage buckets rotate keys or disable public CDN caching (documented behavior preserved without claiming impossible instant CDN cache invalidation).
- If object storage `deleteObject` fails on the cleanup path itself during an upload rollback, errors are logged cleanly without emitting false success document records or success audit events.
