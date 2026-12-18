# 03 — `PHX-027` Recruitment Maker-Checker, Offer Lifecycle & Public Careers Eligibility

**Finding**: `PHX-027` (**P1 High**, Recruitment & Public Careers surface)  
**Status**: `VERIFIED_FIXED` (uncommitted working tree)  
**Date**: 2026-12-16

---

## 1. Requisition & Offer Defects Fixed

1. **No Swallowed Submission Errors**: Replaced `try { await this.approvalEngine.submit(...) } catch {}` in `HrmsRecruitmentService.createRequisition` and `createOffer` with transactional [`submitLinkedApprovalInTx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-approval-consistency.ts) inside `$transaction`. Only explicit `APPROVALS_DISABLED` triggers `NO_WORKFLOW` mode; infrastructure/DB/permission errors roll back creation cleanly.
2. **State Machine & Reviewed-Payload Binding**: Pure validators [`validateRequisitionTransition`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-lifecycle-consistency.ts) and `validateOfferActionTransition` reject illegal skips (e.g., `REJECTED -> APPROVED`, `PENDING_APPROVAL -> SEND`, `APPROVED -> ACCEPT`, `ACCEPTED -> DECLINE` return `409`). Decisions optionally bind `expectedReviewHash` / `expectedAnnualCtc` via SHA-256 (`computeRequisitionReviewHash`, `computeOfferReviewHash`) and reject mid-flight tampering with `409 REVIEWED_PAYLOAD_MISMATCH`.
3. **Person-Level Maker-Checker SoD & Department Scope**: `decideRequisition` and `actOnOffer` (`APPROVE` / `REJECT`) enforce [`assertIndependentRecruitmentOrExitActor`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-lifecycle-consistency.ts) against `requestedById` / `createdById` and candidate workspace user accounts (`No !isOwner bypass`), plus `assertDepartmentScope` via `resolveManagedAndMemberDepartmentIds` when caller permission scope is `DEPARTMENT` or `TEAM`.
4. **Linked Approval Coordination & Concurrency**: Pending items linked to `ApprovalRequest` route through `decideLinkedApproval`, respecting multi-stage `IN_REVIEW` without premature domain mutation, and reconcile under `pg_advisory_xact_lock`, `HrmsAccessService.lockAndReassertAccess`, `assertAuthoritativeLinkedApproval`, conditional `updateMany`, in-TX audit, and deterministic `OutboxEvent` persistence. `WITHDRAW` / `CLOSED` syncs active approval requests via `ApprovalEngineService.withdraw` / `.cancel`.

---

## 2. Public Careers Portal Eligibility (`CAREER-01..10`)

Implemented one shared eligibility predicate across [`resolveActivePublicWorkspace`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-recruitment.service.ts), `getPublicCareersPortal`, new endpoint [`GET /public/careers/:workspaceSlug/jobs/:openingId`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms-public-careers.controller.ts), and `submitPublicApplication`:

- **Workspace & Organization**: `type !== 'PERSONAL'`, `status === 'ACTIVE'`, `deletedAt === null`, `archivedAt === null`, `suspendedAt === null`, active non-deleted parent `organization`, active HRMS entitlement + `features.recruitment`, and `settings.careersPortalEnabled === true`.
- **Job Opening**: `status === 'OPEN'`, `isPublic === true`, `!closedAt || closedAt > now`, `filledCount < vacancyCount`, and `!requisitionId || requisition.status === 'APPROVED'`.
- **DTO Stripping & Concurrency**: Output goes exclusively through `serializePublicJobOpening` (exposing remaining `vacancyCount`, omitting `requisitionId`, `hiringManagerEmployeeId`, and hidden salary ranges). Submission re-checks eligibility under `SELECT ... FOR SHARE` (`workspaces`) and `SELECT ... FOR UPDATE` (`hrms_job_openings`), deleting any pre-uploaded resume asset if the TX aborts.
