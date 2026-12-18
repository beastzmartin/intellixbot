# 01 — `PHX-005` Employee Document Authorization & Cross-Route Parity

**Finding**: `PHX-005` (**P1 High**, canonical severity preserved)  
**Status**: `VERIFIED_FIXED` (uncommitted working tree on `fix/bugs-and-misc-improvements`)  
**Date**: 2026-12-16

---

## 1. Pre-Fix Reproduction Evidence

Executed via synthetic PG16 reproduction against `phoenix_p06_part01_test`:

| Probe | Pre-Fix Observation | Post-Fix Behavior |
| --- | --- | --- |
| Scoped Sales HR coordinator uploading/deleting Finance employee doc | Route-level scope verified in HR directory, but HRMS/asset download edge paths diverged on account-less employees and confidential writes lacked `HRMS_DOCUMENTS_CONFIDENTIAL` gate (`phx005_nonConfidentialDeletedConfDoc: true`) | Both HR (`/workspaces/:id/employees/:empId/documents`) and HRMS (`/workspaces/:id/hrms/documents`) + `/files/assets/:assetId` share consistent employee visibility (`resolveVisibleEmployeeIds`), `deletedAt: null` validation, and confidential write enforcement before storage mutations |
| Cross-employee document ID substitution | Mismatched `employeeId` + `documentId` risk if ownership checks skipped `employeeId` filter | Scoped queries bind `id`, `workspaceId`, `employeeId`, and `deletedAt: null`; mismatches fail with `404` and zero storage mutations |
| Account-less employee (`userId: null`) asset download | `FilesController.authorizeEmployeeDocumentAsset` fell back solely to `resolveVisibleEmployeeUserIds`, failing when `emp.userId === null` | Switched to `HrmsAccessService.resolveVisibleEmployeeIds(actorId, workspaceId, scope)` supporting both linked and account-less employees |

---

## 2. Implemented Authorization Controls

1. **Pre-Storage Scope & Permission Ordering ([`employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/employees.service.ts), [`hrms-documents.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-documents.service.ts))**:
   - `EmployeesService.resolveEmployeeForDocuments` validates `workspaceId` and `deletedAt: null` (with mock-safe fallback), then asserts `EMPLOYEES_VIEW`/`EMPLOYEES_MANAGE` and `assertEmployeeVisibilityScope` via `getVisibleEmployeeIdsForScope` **before** calling `PlatformStorageService.uploadFile` or `deleteObject`. Empty files (`size === 0` / missing buffer) are also rejected before storage allocation.
   - `HrmsDocumentsService` enforces `HRMS_DOCUMENTS_MANAGE` + `resolveVisibleEmployeeIds` across `uploadDocument`, `uploadNewVersion`, `deleteDocument`, `recordAcknowledgment`, and `generateFromTemplate`, plus `HRMS_DOCUMENTS_CONFIDENTIAL` (`403 CONFIDENTIAL_DOCUMENTS_FORBIDDEN`) whenever `isConfidential === true`, `hrOnly === true`, or template generation targets confidential output.
2. **Unified Asset Download & Presigned URL Authorization ([`files.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/integrations/files.controller.ts))**:
   - `/files/assets/:assetId`, `/files/assets/:assetId/presigned-url`, and `/files/assets/:assetId/download` validate workspace membership, employee scope (`resolveVisibleEmployeeIds`), and confidential clearance before streaming or issuing expiring presigned URLs.
3. **Employee Self-Service Isolation ([`my-workplace.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/my-workplace.service.ts))**:
   - `listMyDocuments`, `downloadMyDocument`, and `acknowledgeMyDocument` exclude `HR_ONLY` and confidential HR-only records and restrict access to `emp.userId === actorId`.

---

## 3. Verification

- **Unit**: [`hr-lifecycle-part04.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hrms/hr-lifecycle-part04.spec.ts) (`7/7`), [`phoenix-authz-policy.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/phoenix-authz-policy.spec.ts) (`PHX-005` HR document scope suite), [`my-workplace.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/my-workplace.spec.ts).
- **PG16 E2E**: [`employee-lifecycle-part04-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/employee-lifecycle-part04-postgres.e2e-spec.ts) (`DOC-01..11` verified against live PostgreSQL 16 + storage spy), [`phoenix-tenant-isolation-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/phoenix-tenant-isolation-postgres.e2e-spec.ts) (`both PHX-005 employee document cases PASS`), and [`my-workplace-security-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/my-workplace-security-postgres.e2e-spec.ts) (`2/2 PASS`).
