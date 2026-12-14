# 08 — HRMS, Payroll and Employee Self-Service

> **Audit Scope**: Employee profiles & directory (`hrms-employees`, `hr/employees`), Onboarding & Offboarding (`hrms-offboarding`), Recruitment & Public Careers (`hrms-recruitment`), Leave & Holiday policies (`hrms-leave`), Payroll Runs, Calculator, Retro & Reversals (`hrms-payroll-runs`, `payroll-calculator.ts`), Expenses & Benefits (`hrms-expenses-benefits`), Performance (`hrms-performance`), and Employee Self-Service (`my-workplace.service.ts`, `hrms-self-service`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027`, `PHX-028`, `PHX-033`.

---

## 1. Module Coverage & Architectural Assessment

HRMS and Payroll represent one of the largest and highest-risk domains in Intellix.Bot, storing PII (salaries, bank/tax records, disciplinary/exit notes, employee documents) and computing payroll obligations.

Strengths verified in code:
- **Core Pay Math (`backend/src/modules/hrms/domain/payroll-calculator.ts`)**: Uses `Prisma.Decimal` for statutory/earnings/deduction arithmetic rather than JS IEEE-754 floats.
- **Employee Self-Service (`my-workplace.service.ts:1350-1430,1488-1560`)**: `listMyPayslips`, `getMyPayslipDetail`, `createMyExpenseClaim`, and asset endpoints bind queries tightly to the authenticated caller's membership/employee record rather than accepting arbitrary `employeeId` params in self-service lookups.
- **Payroll Run Finalization & Publishing (`hrms-payroll-runs.service.ts:1941-2135,2775-2834`)**: Separates prepare/finalize/publish steps at the controller surface and enforces published states for employee payslip visibility.

Despite these strengths, **critical P0/P1 defects make Enterprise HRMS & Payroll UNSAFE for production launch**:
1. **Payslip Unique-Constraint Crash (`PHX-024`, P0)** breaks off-cycle, corrected, and post-reversal payroll runs in the same pay period.
2. **Maker-Checker / Separation-of-Duties (SoD) Bypass (`PHX-025`, P0)** allows a single actor with `HRMS_PAYROLL_PREPARE` to decide/reverse retro adjustments and unilaterally finalize reversal payroll runs.
3. **Approval Bypass & Swallowed Governance Failures (`PHX-026`, P0)** in Expenses, Benefits, and Performance flows (`AUD-03`/`05`/`06` still unfixed or partially bypassed).
4. **Recruitment, Offboarding & Public Careers Gaps (`PHX-027`, P1)** plus **Missing Scope Filter on HR Employee Documents (`PHX-005`, P1)**.
5. **Cascade Deletion on Payroll/Audit Records (`PHX-033`, P1)** and **`Float` Precision Columns (`PHX-028`, P2)**.

Note on Statutory Compliance: **Statutory/jurisdictional payroll compliance cannot be certified** in this audit because country/state-specific tax, PF/ESI/social-security, and labor-law rulebooks have not been supplied or benchmarked against certified external specifications.

---

## 2. Detailed Findings

### PHX-024 — Payslip number collision (`P2002`) crashes second, off-cycle, or post-reversal payroll runs in the same month
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Payroll (`hrms-payroll-runs`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`, `backend/prisma/schema.prisma`
- **Exact line numbers**: `hrms-payroll-runs.service.ts:2032`; `schema.prisma` (`HrmsPayslip @@unique([workspaceId, payslipNumber])`)
- **Relevant function or component**: `HrmsPayrollRunsService.finalizeRun`
- **Root cause**: `finalizeRun` formats payslip numbers as `` `PS-${periodKey}-${employeeCode}` `` without incorporating `runNumber`, `run.id` suffix, or sequence counter, even though `schema.prisma` enforces `@@unique([workspaceId, payslipNumber])`.
- **Current behavior**: Any organization running a second payroll run in the same period (bonus/off-cycle run, split contractor/full-time runs, or replacement run after reversing a mistaken run) crashes `finalizeRun` with Prisma `P2002` unique constraint violation.
- **Expected behavior**: `payslipNumber` must uniquely incorporate the run sequence (e.g., `PS-${periodKey}-R${run.runNumber}-${employeeCode}`) or a monotonic sequence per `(workspaceId, periodKey, employeeCode)`.
- **Affected roles**: Payroll Managers, HR Admins, Finance, Employees awaiting off-cycle/corrected payslips.
- **Required conditions**: Finalizing more than one payroll run containing the same employee in a single `periodKey` (month/cycle).
- **Business impact**: Payroll runs fail completely after correction/reversal or bonus runs, halting employee salary disbursement and payslip issuance.
- **Security impact**: Availability / financial workflow Denial of Service.
- **Founder explanation**: If HR makes a mistake in May's payroll, reverses it, and tries to run May's payroll again (or runs a mid-month bonus run), the system crashes because it tries to reuse the exact same payslip receipt number (`PS-YYYYMM-EMP01`).
- **Safe local verification procedure**: In local integration tests, finalize payroll Run #1 for Period P, execute a second run or reverse + create Run #2 for the same employee in Period P, and call `finalizeRun`; observe `P2002` unique constraint failure on `payslipNumber`.
- **Recommended fix**: Include run identifier (`runNumber` or short deterministic sequence) in `payslipNumber` generation inside `finalizeRun`, and guard against silent reuse of retired numbers from reversed runs.
- **Regression tests required**: Integration test finalizing two payroll runs (regular + off-cycle, and reversed + corrected re-run) for the same employee and period without collision.
- **Dependencies**: Coordinate with `PHX-025` (`reverseRun`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-025 — Maker-checker SoD bypass on retro payroll adjustments and single-actor auto-finalized reversals
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Payroll (`hrms-payroll-runs`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`
- **Exact line numbers**: `2421-2466,2524-2591,2612-2705`
- **Relevant function or component**: `decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun`
- **Root cause**:
  1. `decideRetroAdjustment` and `reverseRetroAdjustment` validate against `HRMS_PAYROLL_PREPARE` permissions rather than requiring distinct approval authority (`HRMS_PAYROLL_APPROVE`/`FINALIZE`) and fail to block `createdById === actorId` self-approval.
  2. `reverseRun` immediately transitions/auto-finalizes a full payroll reversal under a single actor without two-person maker-checker authorization.
- **Current behavior**: A payroll preparer can create a retroactive pay increase for themselves (or a confederate), approve it themselves, or unilaterally finalize a payroll reversal without independent checker sign-off.
- **Expected behavior**: Enforce strict separation of duties (`actorUserId !== record.createdById` and `actorUserId !== targetEmployee.userId`), require dedicated approval permission on retro decisions and reversals, and use atomic conditional updates (`PENDING` -> `APPROVED`/`REJECTED`).
- **Affected roles**: Payroll Preparers vs Payroll Approvers, Company Owners, Finance Auditors.
- **Required conditions**: User holds `HRMS_PAYROLL_PREPARE` (or payroll reverse permission).
- **Business impact**: Direct insider payroll fraud (unauthorized retro salary adjustments) and unapproved reversal of settled company payroll runs.
- **Security impact**: Critical maker-checker & privilege control bypass.
- **Founder explanation**: One payroll staff member can add a backdated bonus/pay adjustment and approve it themselves without a second manager's check, or single-handedly reverse an already finalized payroll run.
- **Safe local verification procedure**: In local tests, create a retro adjustment as User P (`HRMS_PAYROLL_PREPARE` only), then call `decideRetroAdjustment` as User P; observe successful approval.
- **Recommended fix**: Require `HRMS_PAYROLL_APPROVE` / governance permission for `decideRetroAdjustment`, `reverseRetroAdjustment`, and `reverseRun` approval; prohibit `creator === approver` and `subjectEmployee === approver`; route through centralized maker-checker / `decideLinkedApproval`.
- **Regression tests required**: Integration tests asserting `403` when preparer attempts self-approval of retro adjustments or single-actor finalization of reversals.
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-026 — Expenses, Benefits, and Performance bypass `decideLinkedApproval`, swallow approval errors, and permit decision races
- **Severity**: P0 (Critical)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Expenses, Benefits & Performance
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts`, `backend/src/modules/hrms/services/hrms-performance.service.ts`
- **Exact line numbers**: `hrms-expenses-benefits.service.ts:348-440,606-738`; `hrms-performance.service.ts:664-682`
- **Relevant function or component**: Expense claim / benefit approval & submission handlers; Performance cycle/review actions
- **Root cause**: Continuation of historical issues `AUD-03`, `AUD-05`, and `AUD-06`:
  - Handlers mutate domain records directly instead of calling unified `decideLinkedApproval`, breaking central workflow guarantees and maker-checker checks.
  - Errors from approval workflow submission (`submit`) are caught/swallowed or handled non-atomically, allowing claims/requests to advance when workflow governance fails.
  - Concurrent expense/benefit approvals lack atomic `PENDING` conditional updates, creating double-approval and double-reimbursement payout risks.
- **Current behavior**: Expense reimbursements, benefits enrollment decisions, and performance workflows can bypass multi-level approval chains, silently fail governance sync, or race on simultaneous approvals.
- **Expected behavior**: Every governed HRMS action must route exclusively through transactional `decideLinkedApproval` / atomic workflow registration (`PENDING` guard, maker-checker check, zero swallowed errors).
- **Affected roles**: Employees, Line Managers, HR Managers, Finance Reviewers.
- **Required conditions**: Active approval policy or two simultaneous approval requests.
- **Business impact**: Unauthorized financial reimbursements, duplicate payouts, and unapproved HR ratings/benefits.
- **Security impact**: Critical approval bypass & financial double-spend race.
- **Founder explanation**: When employees submit expenses or benefits claims, errors in the approval engine can be silently ignored or two managers clicking Approve together can double-approve the same payout.
- **Safe local verification procedure**: Simulate failing approval engine or send two concurrent approve calls on a single pending expense claim in local integration tests.
- **Recommended fix**: Remove direct status-flip paths; mandate atomic `$transaction` around `submitLinkedApproval` (no catch-and-continue) and `decideLinkedApproval` with `updateMany` `PENDING` lock + SoD validation.
- **Regression tests required**: Integration & concurrency tests for expense claims, benefit approvals, and performance sign-offs verifying atomic failure propagation and single-winner locking.
- **Dependencies**: Historical `AUD-03`, `AUD-05`, `AUD-06`.
- **Previously reported**: Yes (`AUD-03`, `AUD-05`, `AUD-06` in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

### PHX-005 — HR Employee Document upload and deletion omit team/department visibility scope check
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: HR Employees (`hr/services/employees.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hr/services/employees.service.ts`
- **Exact line numbers**: `513-539,565-588`
- **Relevant function or component**: `EmployeesService.uploadEmployeeDocument`, `EmployeesService.deleteEmployeeDocument`
- **Root cause**: Both methods check workspace membership of `employeeId` without applying `getVisibleEmployeeIdsForScope` for scoped HR/Manager actors (`TEAM`, `DEPARTMENT`, `OWN`).
- **Current behavior**: A scoped manager (e.g., Department Head or Team Manager with document permissions restricted to their team) who knows an employee's ID from another department can upload or delete that outside employee's confidential HR documents.
- **Expected behavior**: Invoke `getVisibleEmployeeIdsForScope` (matching read/directory endpoints) and reject out-of-scope target employees with `403 Forbidden`.
- **Affected roles**: Department Heads, Reporting Managers, Scoped HR Executives vs All Company Employees.
- **Required conditions**: Actor has employee-document upload/delete permission at `TEAM` or `DEPARTMENT` scope and supplies an out-of-scope `employeeId`.
- **Business impact**: Unauthorized tampering with or destruction of contracts, ID proofs, and compliance documents belonging to staff in other departments.
- **Security impact**: Vertical/horizontal scope escalation inside the tenant.
- **Founder explanation**: A manager allowed to upload or remove documents only for their own team can delete or replace passport/contract files for employees in completely different departments if they pass that employee's ID.
- **Safe local verification procedure**: Authenticate as Department A Head with `TEAM`/`DEPARTMENT` scope; invoke document upload or delete targeting Employee B in Department B.
- **Recommended fix**: Call `assertEmployeeInActorScope(workspaceId, actor, targetEmployeeId)` using `getVisibleEmployeeIdsForScope` at the start of `uploadEmployeeDocument` and `deleteEmployeeDocument`.
- **Regression tests required**: Integration tests verifying `403` for cross-department/cross-team document upload and delete under scoped roles.
- **Dependencies**: None.
- **Previously reported**: Yes (HRMS / RBAC Scope Audit).
- **Current verification status**: `PARTIALLY FIXED` (read paths hardened; doc write paths missed).

---

### PHX-027 — Recruitment & Offboarding bypass self-approval/scope/approval-engine; Public Careers exposes non-active workspaces
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: HRMS Recruitment & Offboarding
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/hrms/services/hrms-recruitment.service.ts`, `backend/src/modules/hrms/services/hrms-offboarding.service.ts`
- **Exact line numbers**: `hrms-recruitment.service.ts:247-273,918-957,1172-1228`; `hrms-offboarding.service.ts:223-282`
- **Relevant function or component**: `decideRequisition`, `actOnOffer`, `getPublicCareersPortal`, `submitPublicApplication`, `decideExit`
- **Root cause**:
  1. `decideRequisition`, `actOnOffer`, and `decideExit` lack self-approval prohibition (`creator !== approver`), omit strict state-transition guards, bypass `decideLinkedApproval`, and (`decideExit`) lack reporting/HR exit scope enforcement.
  2. `getPublicCareersPortal` and `submitPublicApplication` look up workspace by slug without filtering `status === 'ACTIVE'`, permitting suspended or archived tenant portals to remain publicly readable/submittable.
- **Current behavior**: Suspended organizations retain live public job portals accepting candidate PII; requisitions, offers, and offboarding exits can be self-approved or decided outside valid state transitions.
- **Expected behavior**: Gate public careers endpoints on `workspace.status === 'ACTIVE'`; enforce state machine transitions, maker-checker prohibition, and `decideLinkedApproval` on recruitment & exit decisions.
- **Affected roles**: Recruiters, Hiring Managers, Candidates (public PII), HR Admins.
- **Required conditions**: Suspended workspace retaining published jobs, or hiring/HR user acting on requisition/offer/exit.
- **Business impact**: Unauthorized hiring offers, unapproved staff exits/settlements, and candidate PII collection into suspended tenant accounts.
- **Security impact**: Approval bypass, scope bypass, and improper suspended-tenant exposure.
- **Founder explanation**: Job requisitions, offer letters, and employee exits can be self-approved out of order, and companies whose accounts were suspended still show an active public careers page collecting applicant resumes.
- **Safe local verification procedure**: Suspend a synthetic workspace in local tests and `GET /careers/:slug` / `POST` application; also call `decideRequisition` as the requisition creator.
- **Recommended fix**: Add `status: 'ACTIVE'` to workspace query in `getPublicCareersPortal` and `submitPublicApplication`; route requisition/offer/exit decisions through atomic state guards + maker-checker + `decideLinkedApproval`.
- **Regression tests required**: Integration tests for suspended-workspace public careers 404, valid transition enforcement, and SoD rejection on requisitions/offers/exits.
- **Dependencies**: Coordinate with `PHX-026`.
- **Previously reported**: Yes (HRMS Deep Audit).
- **Current verification status**: `PARTIALLY FIXED`.

---

### Linked Cross-Module Findings in HRMS & Payroll
- **PHX-028 (P2)**: `schema.prisma` `Float` columns in `HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsLeaveLedger`, `HrmsPayrollRetroAdjustment` introduce floating-point drift in leave balances, shift allowances, and retro payable days.
- **PHX-033 (P1)**: `schema.prisma` `onDelete: Cascade` on `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, and `HrmsAuditLog` creates catastrophic financial/audit loss risk if an `Employee` or `Workspace` record is hard-deleted instead of soft-deactivated.

---

## 3. Verification Status Summary
- `payroll-calculator.ts` and `my-workplace.service.ts` exhibit sound foundational patterns (`Prisma.Decimal` math, strict session-user binding).
- Static findings `PHX-005`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-027` are confirmed in source; backend runtime tests executing separately.
