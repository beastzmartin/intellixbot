# Phase 06 · Part 01 — 02: Payroll Run & Payslip Identity Specification

## 1. Separation of Concerns

| Concept | Authoritative Representation | Stability Guarantee |
|---|---|---|
| **Business Period** | `periodKey` (`YYYY-MM`) + `periodStart`/`periodEnd` | Reporting and cycle classification only; never sole uniqueness key |
| **Immutable Payroll Run Identity** | `HrmsPayrollRun.id` (UUID) + immutable `runNumber` (`@@unique([workspaceId, runNumber])`) | Allocated under workspace+period advisory lock (`hrms_payroll_period:<wsId>`, `periodKey`); never mutated post-creation |
| **Internal Payslip Issuance Identity** | `(workspaceId, payrollRunId, employeeId)` + `runItemId` (`@unique`) | Enforced at PostgreSQL level by `hrms_payslips_workspace_id_payroll_run_id_employee_id_key` and `hrms_payslips_run_item_id_key` |
| **Visible Payslip Number** | `HrmsPayslip.payslipNumber` (`@@unique([workspaceId, payslipNumber])`) | Format `PS-<runNumber>-<employeeCodeSnapshot>` (e.g., `PS-PR-202611-01-EMP-001`, `PS-OC-202611-02-EMP-001`, `PS-PR-202611-04-EMP-001`) |
| **Document Identity & Rendering** | `HrmsPayslip.id` + AES-256-GCM `snapshotEncrypted` + SHA-256 `snapshotHash` | On-demand PDF rendered strictly from immutable encrypted snapshot; download filename sanitized from immutable `payslipNumber` |

---

## 2. Number Generation & Collision Classification (`payroll-payslip-identity.ts`)

- **Candidate allocation**:
  - Attempt `0`: `PS-<sanitizedRunNumber>-<sanitizedEmployeeCode>`
  - Attempt `1` (only if an unrelated issuance already occupies Attempt `0`): `PS-<sanitizedRunNumber>-<sanitizedEmployeeCode>-<6-char-runId-token>`
  - Attempt `2..15`: `PS-<sanitizedRunNumber>-<sanitizedEmployeeCode>-<6-char-runId-token>-<attempt>`
- **Strict collision separation**:
  - `SAME_ISSUANCE` (`run_item_id` or `workspace_id, payroll_run_id, employee_id`): recovers the committed row only after verifying `payrollRunId === run.id && employeeId === item.employeeId && runItemId === item.id`.
  - `VISIBLE_NUMBER_COLLISION` (`workspace_id, payslip_number`): **never** reuses an unrelated run's payslip; rolls back to PostgreSQL `SAVEPOINT` and advances to the next deterministic candidate.
  - `PAYSLIP_ISSUANCE_INCONSISTENCY`: if a legacy row has mismatched `runItemId` for `(payrollRunId, employeeId)`, finalization fails closed (`409`) without deleting or overwriting historical data.

---

## 3. Coexistence & Post-Reversal Rules

- **Regular Payroll (`REGULAR`)**: Existing policy preventing two active non-reversed `REGULAR` runs in the same `(workspaceId, periodKey, legalEntityId, branchId, departmentId)` scope is preserved (`409 DUPLICATE_PAYROLL_RUN`).
- **Off-Cycle Payroll (`OFF_CYCLE`)**: Coexists with active `REGULAR` runs in the same month with its own `runNumber` (`OC-YYYYMM-NN`), `payrollRunId`, issuance row, and distinct `payslipNumber`.
- **Reversal (`REVERSAL`) & Replacement (`REGULAR`/`CORRECTION` with `correctsRunId`)**:
  - `REVERSAL` runs store compensating negative amounts, mark the original run `REVERSED` (`reversedByRunId`), leave original published payslips untouched, and are blocked from `finalizeRun` / `publishRunPayslips` / `exportBankTransferAdvice`.
  - Once the original `REGULAR` run is `REVERSED`, a replacement `REGULAR` (or `CORRECTION`) run referencing `correctsRunId` (verified to belong to the same `workspaceId`) finalizes and issues its own distinct payslip, hidden from employee self-service until explicitly published.
  - Reversal authorization / maker-checker SoD redesign (`PHX-025`) remains scoped to Part 6.2.

---

## 4. Employee Code / Name Mutation & Historical Compatibility

- Employee code (`Employee.employeeCode`) and `fullName` are mutable in `HrmsEmployeesService.updateEmployee`.
- Historical published payslips retain their original `id`, `payslipNumber`, `publishedAt`, `snapshotHash`, and encrypted snapshot (`snap.employee.employeeCode`, `snap.employee.fullName`).
- Self-service lookups (`MyWorkplaceService`, `HrmsSelfServiceService`, `HrmsPayrollRunsService.listPayslips`) join by immutable `employeeId`, so renamed employees continue to access all historical payslips while new runs issue numbers using their current code without colliding.
- Legacy historical payslips (`PS-YYYYMM-EMPCODE`) remain valid, untouched, and retrievable alongside post-fix payslips (`PS-PR-YYYYMM-NN-EMPCODE`).
