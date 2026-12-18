# PHX-026 Baseline & Pre-Fix Reproduction (`Phase 06 Part 3 of 4`)

**Date**: 2026-12-16  
**Branch**: `fix/bugs-and-misc-improvements`  
**Base Commit**: `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–06 Part 2 & Groq Parts 01–03 working tree)  
**Canonical Finding**: `PHX-026` (**P0** — severity preserved, original aliases `AUD-03`, `AUD-05`, `AUD-06`, `SEC-007`)  

---

## 1. Original Audit Evidence

Source: [`08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md`](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md)

The audit documented that:
1. `HrmsExpensesBenefitsService` (`createExpenseClaim`, `createLoanOrAdvance`, `enrollEmployeeBenefit`) swallowed linked-approval submission errors and left domain records in inconsistent or immediately actionable states.
2. `decideExpenseClaim`, `decideLoanOrAdvance`, and benefit enrollment flows bypassed `decideLinkedApproval` / `ApprovalEngineService` when a linked workflow was configured (`approvalRequestId`), permitting manual overrides while the linked `ApprovalRequest` stayed `PENDING`.
3. `decideLoanOrAdvance` lacked a single-transaction conditional claim (`status: 'PENDING_APPROVAL'`), allowing concurrent approval/rejection races to generate repayment schedules alongside rejection, and falsely stamped `disbursedAt` during approval.
4. `HrmsPerformanceService.submitRecommendation` swallowed approval-submission errors inside `catch {}`, and `decideRecommendation` bypassed `decideLinkedApproval` and lacked an atomic conditional claim (`PENDING_APPROVAL`), creating duplicate `HrmsEmploymentHistory` rows on replay.

---

## 2. Live Pre-Fix Synthetic Reproduction (PostgreSQL 16)

Executed pre-fix against isolated PostgreSQL 16 database `phoenix_p06_part01_test` (`88` migrations applied; synthetic workspace cleaned up on exit `0`):

| Defect Observed Pre-Fix | Synthetic Probe Result | Exact Observed Outcome |
| --- | --- | --- |
| **Defect 1 (Expense swallowed adapter outage)** | `defect1_expenseSwallowedAdapterError: true` | `createExpenseClaim` committed `HrmsExpenseClaim` even when `approvalEngine.submit` threw |
| **Defect 2 (Expense manual bypass of linked workflow)** | `defect2_expenseBypassedLinkedApproval: true` | `decideExpenseClaim` set `expStatus: "APPROVED"` while linked `ApprovalRequest` remained `expApprovalStatus: "PENDING"` |
| **Defect 3 (Loan manual bypass + false disbursement timestamp)** | `defect3_loanBypassAndFalseDisbursed: true` | `decideLoanOrAdvance` set `loanStatus: "ACTIVE"` with `loanDisbursedAtSetOnApproval: true` while linked `ApprovalRequest` stayed `loanApprovalStatus: "PENDING"` |
| **Defect 4 (Performance swallowed error + replay duplication)** | `defect4_perfSwallowedAdapterError: true`, `defect4_perfDuplicateHistoryOnReplay: true` | `submitRecommendation` ignored submission failure and `decideRecommendation` replay produced `perfHistoryRowCount: 2` |
| **Defect 5 (Benefits ignored matching approval workflow)** | `defect5_benefitIgnoredWorkflow: true` | `enrollEmployeeBenefit` immediately set `ENROLLED` without creating or waiting on a linked `ApprovalRequest` |

---

## 3. Preserved Guarantees Across Prior Phoenix Phases

All repairs in Part 6.3 strictly preserve:
- **Part 6.1 (`PHX-024`)**: `HrmsPayslip` canonical issuance identity `@@unique([workspaceId, payrollRunId, employeeId])`, finalization idempotency, atomic expense/repayment claims during `finalizeRun`, and historical published payslip immutability.
- **Part 6.2 (`PHX-025`)**: `HrmsPayrollRunsService` person-level Maker-Checker SoD (`payroll-maker-checker.ts`), fail-closed owner policy (`FD-02`), sorted advisory locks, `lockAndReassertPayrollAccess`, and two-step retro/run reversals.
- **Phase 02–05**: Workspace tenant isolation, active membership & RBAC scopes (`ALL` / `DEPARTMENT` / `OWN`), exact `Decimal` arithmetic (`roundMoney`, `D`), and closed attendance-period immutability.
- **Scope Excluded (Part 6.4+)**: Recruitment, Offboarding, Public Careers (`PHX-005`/`PHX-027`), LocationRetention (`PHX-028`), cascade retention overhaul (`PHX-033`), Web dependency upgrades (`PHX-037`), and actual bank payout disbursement.
