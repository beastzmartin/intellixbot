# 14 — Billing, Subscription and Financial Integrity

> **Audit Scope**: Organization & Personal plans (`billing`, `portal.service.ts`, `modular.controllers.ts`, `modular-portal.service.ts`, `customer.controllers.ts`), Subscriptions & Module/Seat Entitlements (`subscription.service.ts`), Centralized & Workspace Wallets (`central-wallet.service.ts`, `wallets.service.ts`), Payment Gateways (`Razorpay`/`Stripe` in `gateways.ts`), AI Billing (`ai-billing.service.ts`), Invoices, Trials, and Webhook Reconciliation.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-015`, `PHX-024`, `PHX-025`, `PHX-026`, `PHX-028`, `PHX-031`, `PHX-033`, `PHX-037`.

---

## 1. Module Coverage & Architectural Assessment

Inspected modules and files:
- `backend/src/modules/billing/billing.service.ts` (`300-564,840-931`)
- `backend/src/modules/billing/gateways.ts` (`1-100,170-268`)
- `backend/src/modules/billing/customer.controllers.ts` (`1-90`)
- `backend/src/modules/billing/portal.service.ts` (`1-305`)
- `backend/src/modules/billing/modular.controllers.ts` (`1-100`) & `modular-portal.service.ts` (`1-100`)
- `backend/src/modules/wallets/central-wallet.service.ts` (`462-655`) & `wallets.service.ts` (`35-177,215-277`)
- `backend/src/modules/subscription/subscription.service.ts`
- `backend/src/modules/ai-billing/ai-billing.service.ts` (`:813`) & `platform-ai-control.controller.ts` (`:399`)
- Web UI: `web-frontend/src/app/billing/page.tsx` (`1-100`), `web-frontend/src/components/billing/PersonalBilling.tsx` (`1-100`)

Notable financial strengths verified in source:
- **Wallet Concurrency & Idempotency**: `CentralWalletService` (`462-655`) and `WalletsService` (`35-177,215-277`) implement transactional row locking / atomic debit guards and idempotency keys for wallet credits and debits, preventing classic negative-balance races on direct wallet calls.
- **Payment Gateway Signature Handling**: `gateways.ts` (`1-100,170-268`) handles Razorpay and Stripe webhook signature checks and idempotent billing reconciliation inside `BillingService` (`300-564,840-931`).
- **Personal Billing Accessibility**: `customer.controllers.ts`, `portal.service.ts`, `billing/page.tsx`, and `PersonalBilling.tsx` expose dedicated personal billing access without requiring organization-level admin roles (`PERSONAL` workspace billing regression check passed in source).

Critical & High risks that threaten financial & SaaS billing integrity:
1. **Seat-Limit Subscription Bypass (`PHX-015`, P1)**: `WorkspacesService.reactivateMember` bypasses seat quota limits for `SUSPENDED` members, and `convertGuestToMember` bypasses seat checks and owner protections.
2. **Active Automations Bypass Module-Disablement / Downgrade (`PHX-031`, P2)**: `AutomationRuntimeService` continues running rules tied to disabled/unsubscribed modules.
3. **Floating-Point Drift in AI Nano-Dollar Billing (`PHX-031`, P2)**: `ai-billing.service.ts:813` (`::float8`) and `platform-ai-control.controller.ts:399` (`Math.round(dto.amountUsd * 1e9)`).
4. **Cascade Deletion on Financial & Ledger Records (`PHX-033`, P1)**: `schema.prisma` sets `onDelete: Cascade` on `AiCreditEntry`, `HrmsPayrollRun`, `HrmsPayslip`, and `HrmsLoanRepayment` from `Workspace` / `Employee`.
5. **Dual / Legacy vs Modular Billing Portal Coexistence (`PHX-037`, P2)**: Both `portal.service.ts` and `modular-portal.service.ts` / `modular.controllers.ts` serve overlapping subscription/billing concerns, increasing divergence risk when changing pricing plans or seat rules.

Note on live gateway verification: **Zero real Razorpay/Stripe API calls or monetary charges** were executed per Mandatory Audit Rule 8.

---

## 2. Detailed Cross-Referenced Findings

### PHX-015 (Billing / Seat Integrity Scope) — Seat-limit enforcement bypass in member reactivation & guest conversion
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Workspaces Membership & Subscriptions (`workspaces.service.ts`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/workspaces/workspaces.service.ts`
- **Exact line numbers**: `2532-2540,3049-3163`
- **Relevant function or component**: `reactivateMember`, `convertGuestToMember`
- **Root cause**: Active subscription seat validation (`SubscriptionService` seat check) runs on normal invitations/member additions, but `reactivateMember` (specifically transitioning `SUSPENDED` members back to `ACTIVE`) and `convertGuestToMember` skip or inconsistently apply active seat quota checks.
- **Current behavior**: A tenant on a capped seat plan (e.g., 5 paid seats) can invite extra users as free/guest seats or suspend/reactivate users to exceed paid seat limits without upgrading their subscription.
- **Expected behavior**: Wrap both `reactivateMember` and `convertGuestToMember` inside transactional seat-count verification (`SELECT ... FOR UPDATE` / serialized seat lock on subscription row) rejecting additions exceeding `maxSeats`.
- **Affected roles**: Workspace Admins, Owners, Guests, Billing Finance.
- **Required conditions**: Organization is at 100% seat utilization and reactivates a `SUSPENDED` member or converts a `GUEST` to paid `MEMBER`.
- **Business impact**: Direct SaaS subscription revenue leakage via free seat expansion.
- **Security impact**: Entitlement/plan-limit bypass (also pairs with guest-to-member role/owner protection gaps documented in Report `05`).
- **Founder explanation**: Companies that hit their paid user limit can turn free Guests into full Members or reactivate suspended staff to add extra unpaid seats without upgrading their plan.
- **Safe local verification procedure**: Cap synthetic Workspace A at `maxSeats = 2` with 2 active members + 1 guest/suspended user; call `convertGuestToMember` and `reactivateMember` and verify `402`/`403` vs silent `200`.
- **Recommended fix**: Route every transition into a billable active membership state (`acceptInvite`, `addMember`, `reactivateMember`, `convertGuestToMember`) through a single transactional `SubscriptionService.assertSeatAvailableAndIncrement(...)`.
- **Regression tests required**: Concurrency & quota tests verifying hard rejection when seat limit is reached across invitation, reactivation, and guest promotion.
- **Dependencies**: See Report `05` (`PHX-015` full detail).
- **Previously reported**: Yes (Billing / RBAC Guest conversion).
- **Current verification status**: `PARTIALLY FIXED`.

---

### PHX-033 (Financial Data Retention Scope) — `onDelete: Cascade` on Payroll, Loan, and AI Credit Ledger models
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Prisma Schema (`schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: Foreign keys linking `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, and `ApprovalAuditLog` to `Workspace` / `Employee`
- **Relevant function or component**: Prisma relation `onDelete: Cascade` definitions
- **Root cause**: Core accounting, payroll, loan repayment, AI ledger, and compliance audit models specify `onDelete: Cascade` toward parent `Workspace` or `Employee` records instead of `Restrict` / `SetNull` + immutable archival.
- **Current behavior**: Any code path, maintenance script, or future cleanup performing a physical `DELETE` on an `Employee` or `Workspace` row causes PostgreSQL to silently wipe historical payslips, loan repayments, AI credit entries, and audit trails.
- **Expected behavior**: Enforce `onDelete: Restrict` on financial ledger, payroll, payslip, loan repayment, and audit models so PostgreSQL blocks hard deletion of referenced parents, mandating soft deletion (`deletedAt`/`archivedAt`) exclusively.
- **Affected roles**: Platform Admins, Workspace Owners, Payroll Auditors, Finance Teams.
- **Required conditions**: Physical `delete` execution against `Employee` or `Workspace`.
- **Business impact**: Irreversible destruction of tax/payroll statutory records, financial invoices/credits ledger history, and forensic audit logs.
- **Security impact**: Financial integrity & audit-trail destruction risk (violates enterprise accounting retention expectations and `AGENTS.md` §4 zero-data-loss principles).
- **Founder explanation**: The database rules are currently wired so that deleting an employee or company record automatically erases all of their historical payslips, loan repayments, AI billing entries, and audit logs along with them.
- **Safe local verification procedure**: Inspect `schema.prisma` `onDelete: Cascade` clauses on financial & audit relations; attempt delete in local synthetic test transaction (rolling back) to confirm cascading wipe.
- **Recommended fix**: Change `onDelete: Cascade` to `onDelete: Restrict` across all financial (`HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`) and immutable audit tables via safe forward-only Prisma migration.
- **Regression tests required**: Integration test proving PostgreSQL rejects physical `Employee`/`Workspace` deletion when financial/audit children exist, enforcing soft-delete deactivation instead.
- **Dependencies**: Report `15` (`PHX-033`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### Summary of Billing, Payroll & AI Cost Exposure Vectors (§36 Q9)
| Vector | Mechanism | Impact | Audit ID |
|---|---|---|---|
| **Seat Bypass** | `reactivateMember` / `convertGuestToMember` skip quota cap | Unpaid active seats | `PHX-015` |
| **Throttle Collapse** | Global 60 ms throttle TTL allows flood against AI/Voice/WA endpoints | Massive upstream LLM/Whisper/SMS bill | `PHX-012` |
| **Unrestricted Google Maps** | Global shared Google quota counter without per-tenant caps | Unbounded GCP Maps spend / DoS | `PHX-011` |
| **Payroll Retro Self-Approval** | Preparer self-approves backdated salary adjustments & reverses runs alone | Unauthorized company salary disbursement | `PHX-025` |
| **Expense Double-Approve** | Non-atomic decision race / approval-bypass in Expenses & Benefits | Duplicate reimbursement payout | `PHX-026` |
| **AI Float Drift** | `::float8` and `Math.round(amountUsd * 1e9)` conversion | Ledger drift vs LLM invoices | `PHX-031` |
| **Float Attendance Days** | 16 `Float` columns feeding HRMS/Payroll | Payroll fraction drift | `PHX-028` |

---

## 3. Verification Status Summary
- `CentralWalletService` and `WalletsService` atomic debit/idempotency primitives inspected and sound.
- Personal billing endpoints and Web UI routes inspected (`PersonalBilling.tsx`, `billing/page.tsx`).
- Unresolved `P1`/`P2` financial gaps (`PHX-015`, `PHX-031`, `PHX-033`, plus `PHX-012`, `PHX-025`, `PHX-026`, `PHX-028`) preclude billing & financial production sign-off.
