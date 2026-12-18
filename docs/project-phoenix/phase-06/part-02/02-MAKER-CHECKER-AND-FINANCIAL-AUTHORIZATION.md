# Phase 06 Part 2 — Maker-Checker & Financial Authorization (`PHX-025`)

## 1. Stable Person Identity

Separation of duties is enforced on the authenticated **immutable `User.id`** resolved from the verified JWT session (`@CurrentUser('id')` → `actorId`), never on role IDs, role keys, session IDs, or client-supplied initiator/approver fields:

- **Initiator / Preparer Identity**: Persisted authoritatively server-side on initiation (`HrmsPayrollRetroAdjustment.createdById = actorId`, `HrmsPayrollRun.preparedById = actorId`). Editing a pending retro adjustment updates `createdById = actorId` so the editor also becomes the initiator and cannot self-approve.
- **Role-Switch & Multi-Role Immunity**: Switching a user's `WorkspaceMembership.roleId` between `PREPARE`-only and `APPROVE`-only roles, or holding a dual `PREPARE + APPROVE` role, preserves the same `User.id`; `assertPayrollMakerCheckerIndependence` strictly rejects `actorId ∈ initiatorIds`.
- **Fresh-Session Immunity**: Issuing a brand-new OTP login session and fresh JWT yields the same `User.id`; self-approval remains rejected with `403 PAYROLL_MAKER_CHECKER_VIOLATION`.
- **Residual Identity Limitation**: Account-level `User.id` is the repository's canonical person identity. Preventing one physical individual from controlling two unlinked phone numbers / separate `User` accounts is outside the existing identity model and documented transparently.

---

## 2. Independent Reviewer & Conflict-of-Interest Guard

Centralized in pure domain module [payroll-maker-checker.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/payroll-maker-checker.ts):

- `assertPayrollMakerCheckerIndependence({ actorId, initiatorIds, affectedEmployeeUserIds, operation })`:
  1. Rejects empty `actorId` (`403 UNAUTHORIZED_ACTOR`).
  2. Rejects if `actorId` matches any non-null entry in `initiatorIds` (`403 PAYROLL_MAKER_CHECKER_VIOLATION`). **Zero workspace-owner bypass.**
  3. Rejects if `actorId` matches any non-null entry in `affectedEmployeeUserIds` (`403 SELF_APPROVAL_DISALLOWED`), preventing an affected employee who also holds `HRMS_PAYROLL_APPROVE` from approving a retro adjustment, retro reversal, or full payroll-run reversal affecting their own pay.
- Live authority is re-checked inside the PostgreSQL transaction via `HrmsAccessService.lockAndReassertPayrollAccess(tx, actorId, workspaceId, permissions, options)`, which acquires `authz.lockActorAuthority(tx, actorId, { workspaceId })` before re-evaluating active membership and live `HRMS_PAYROLL_APPROVE` permission.

---

## 3. Permission & Scope Matrix

| Operation | Endpoint | Required Permission(s) | Scope Check | SoD (`actor ≠ initiator`) | Affected-Employee CoI (`actor ≠ employee.userId`) |
| --- | --- | --- | --- | --- | --- |
| Create retro adjustment | `POST .../retro-adjustments` | `HRMS_PAYROLL_PREPARE` | `resolveVisibleEmployeeIds` | N/A (sets `createdById`) | N/A (pending only) |
| Update pending retro adjustment | `PATCH .../retro-adjustments/:id` | `HRMS_PAYROLL_PREPARE` | `resolveVisibleEmployeeIds` | N/A (updates `createdById`) | N/A (pending only) |
| Cancel pending retro adjustment | `POST .../retro-adjustments/:id/cancel` | `HRMS_PAYROLL_PREPARE` or `HRMS_PAYROLL_APPROVE` | `resolveVisibleEmployeeIds` | Initiator or approver may cancel pending | N/A (no posting) |
| Decide retro adjustment / retro reversal | `POST .../retro-adjustments/:id/decide` | **`HRMS_PAYROLL_APPROVE` ONLY** | `resolveVisibleEmployeeIds` | **Mandatory (no owner bypass)** | **Mandatory** |
| Initiate retro reversal | `POST .../retro-adjustments/:id/reverse` | `HRMS_PAYROLL_PREPARE` or `HRMS_PAYROLL_APPROVE` | `resolveVisibleEmployeeIds` | N/A (sets `createdById`, `PENDING_REVIEW`) | N/A (pending only) |
| Initiate payroll-run reversal | `POST .../runs/:runId/reverse` | `HRMS_PAYROLL_PREPARE` or `HRMS_PAYROLL_APPROVE` or `HRMS_PAYROLL_FINALIZE` | Run employee scope | N/A (sets `preparedById`, `PENDING_APPROVAL`) | N/A (pending only) |
| Decide payroll-run reversal | `POST .../runs/:runId/reversal/decide` | **`HRMS_PAYROLL_APPROVE` ONLY** | All employees in original run | **Mandatory (no owner bypass)** | **Mandatory (all affected run items)** |
| Cancel pending run reversal | `POST .../runs/:runId/reversal/cancel` | `HRMS_PAYROLL_PREPARE` or `HRMS_PAYROLL_APPROVE` | Run employee scope | Initiator or approver may cancel pending | N/A (no posting) |
| Approve regular/off-cycle run | `POST .../runs/:runId/approve` | **`HRMS_PAYROLL_APPROVE` ONLY** | Workspace/run access | **Mandatory (owner bypass removed)** | Enforced via `reconcileApprovalOutcome` |
| List retro queue / preview valuation | `GET .../retro-adjustments`, `GET .../valuation` | `HRMS_PAYROLL_VIEW` / `PREPARE` / `APPROVE` | **`resolveVisibleEmployeeIds` before query/count** | N/A | N/A |

---

## 4. Single-Owner Workspace Policy Disposition (`FD-02`)

- **Code Enforcement**: Fail-closed. Both `!auth.isOwner` (in `approveRun`) and `ws?.ownerId !== actorId` (in `reconcileApprovalOutcome`) have been removed. A workspace owner who initiates a payroll run, retro adjustment, retro reversal, or payroll-run reversal **cannot** self-approve it.
- **Product Decision Status**: Unresolved Founder decision **`FD-02`** (*Single-owner payroll correction approval*, Owner: Founder / Product Owner). Options documented in [11-FOUNDER-DECISIONS.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/project-phoenix/phase-01/11-FOUNDER-DECISIONS.md) and Part 6.2 completion report:
  1. Keep strict dual-person requirement (require configuring a second authorized checker).
  2. Introduce an explicitly approved, auditable single-seat SMB policy in a dedicated follow-up with explicit Founder sign-off.
  3. Restrict financial correction operations until a second checker is onboarded.
- No undocumented owner bypass exists anywhere in the payroll codebase.
