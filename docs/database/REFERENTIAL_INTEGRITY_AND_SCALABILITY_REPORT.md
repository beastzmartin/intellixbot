# Referential Integrity, Migration Safety & PostgreSQL Scalability Report (Part 9)

## 1. Executive Summary & Schema Inventory

- **Prisma Schema**: `backend/prisma/schema.prisma` (`435` models, `0` enums, `779` `@relation` declarations; `677` explicit `onDelete` actions)
- **Baseline Referential Action Counts (before Part 9)**:
  - `onDelete: Cascade`: `541`
  - `onDelete: Restrict`: `25`
  - `onDelete: SetNull`: `111`
- **Part 9 Referential Hardening (`20270205000000_part9_referential_integrity_and_indexes` + `20270206000000_part9_approval_history_restrict`)**:
  - Converted **`83`** high-risk `onDelete: Cascade` declarations to **`Restrict` (`80`)** or **`SetNull` (`3`)** across billing, AI credits, payroll, compensation, loans, tax, attendance history, approvals, audit logs, and time tracking (`458` `Cascade`, `105` `Restrict`, `114` `SetNull` post-Part-9).
  - Preserved legitimate cleanup of disposable records (`sessions`, `otp_challenges`, `known_devices`, `notifications`, `push_subscriptions`, `attendance_sessions` owned by settled attendance records expired under `DataRetentionService`, `task_drafts`, `task_comments`, `task_attachments`, `task_watchers`, `task_labels`, `task_assignments`) and intact whole-workspace teardown mechanics for the immutable inventory ledger (`inventory_transactions` / `inventory_movements`).

---

## 2. Deletion Path Analysis & Risk Classification

Before changing referential actions, all active delete, trash, archive, retention, and workspace-removal code paths were inspected:

| Code Path | Behaviour Verified | Constraint Compatibility |
|---|---|---|
| `WorkspacesService.deleteWorkspace` / `OrganizationsService.deleteOrganization` / `UsersService.deleteAccount` | Production API paths perform soft deletion (`deletedAt`, `status = 'DELETED'`, `REMOVED` membership transitions via `cleanupWorkspaceOperationalStateTx`) rather than physical `DELETE`. | Safe with `Restrict` |
| `WorkspacesService.removeMember` & `InvitationsService.discardPendingAccount` | Physically deletes only **never-activated** (`INVITED`/`DRAFT`) `Employee` and `WorkspaceMembership` records (`tx.employee.deleteMany`, `tx.workspaceMembership.delete`). Unactivated drafts hold zero payroll, attendance, loan, or claim rows. | Safe with `Restrict` |
| `DataRetentionService.applyRun` (`DEC-344`) | Physically deletes **settled** expired `AttendanceRecord` rows (> retention months; payroll Draft/Processing months blocked) and expired trashed `Task` rows (>12 months) after verified export + 14-day grace. `AttendanceSession` stays `Cascade` from `AttendanceRecord`. `ApprovalRequest.task` moved to `SetNull` so approval history survives trashed task purge. `blockedTaskRoots()` extended to skip tasks referenced by `time_entries` (`Restrict`) or `material_requests` (`NO ACTION`). | Safe with `Restrict` / `SetNull` |
| `HrmsAttendancePeriodService` (`hrms_attendance_period_snapshots`) | Deletes snapshot rows directly via `hrmsAttendancePeriodSnapshot.deleteMany`; protecting `period`, `employee`, `workspace` parents with `Restrict` blocks accidental parent wipes without impeding snapshot recalculation. | Safe with `Restrict` |
| `InventoryMovement` / `InventoryTransaction` | Protected at PostgreSQL trigger level (`inventory_ledger_immutable`) refusing row `UPDATE`/`DELETE` while the owning `workspaces` row still exists; intentional scratch workspace teardown tested in `inventory-core-engine-postgres.e2e-spec.ts`. | Trigger preserved |

### Relationship Classification Summary

1. **Billing, Subscriptions & AI Credits → `Restrict` / `SetNull`**
   - Already protected (`Restrict`): `Wallet.workspace`, `WalletTransaction.wallet`, `BillingCustomer.primaryUser`, `Payment.workspace`, `Refund.payment`, `PaymentReceipt.payment`, `ManualPaymentSubmission.payment`, `CouponRedemption.{coupon,customer,workspace}`.
   - Hardened in Part 9 (`Cascade → Restrict`): `WorkspaceSubscription.workspace`, `WorkspaceInvoice.{workspace,subscription}`, `SubscriptionEvent.subscription`, `SubscriptionItem.subscription`, `AiCreditAccount.workspace`, `AiCreditEntry.workspace`, `AiAddonOrder.workspace`, `AiBillingRequest.workspace`.
   - Hardened in Part 9 (`Cascade → SetNull`): `NotificationUsage.workspace` (`workspace_id` nullable — preserves metered billing usage totals).
2. **HRMS Payroll, Compensation, Loans, Tax, Claims & Attendance History → `Restrict` / `SetNull`**
   - Hardened in Part 9 (`Cascade → Restrict`): `HrmsPayrollRun.workspace`, `HrmsPayrollRunItem.{workspace,payrollRun,employee}`, `HrmsPayrollAdjustment.{workspace,payrollRun,runItem,employee}`, `HrmsPayrollRetroAdjustment.{workspace,employee}`, `HrmsPayrollArrear.{workspace,employee,revision}`, `HrmsPayrollInput.{workspace,employee}`, `HrmsPayslip.{workspace,payrollRun,runItem,employee}`, `HrmsPayslipAccessLog.{workspace,employee}`, `HrmsBankExportBatch.{workspace,payrollRun}`, `HrmsLoanAdvance.{workspace,employee}`, `HrmsLoanRepayment.{workspace,loan,employee}`, `HrmsExpenseClaim.{workspace,employee}`, `HrmsSalaryRevision.{workspace,employee}`, `HrmsEmployeeCompensation.{workspace,employee}`, `HrmsTaxDeclaration.{workspace,employee}`, `HrmsAttendancePeriod.workspace`, `HrmsAttendancePeriodSnapshot.{workspace,period,employee}`, `HrmsLeaveLedger.{workspace,employee,leaveType}`, `HrmsEmploymentHistory.{workspace,employee}`, `HrmsOffboardingCase.{workspace,employee}`, `AttendanceRecord.{workspace,employee}`.
   - Hardened in Part 9 (`Cascade → SetNull`): `AttendanceRecord.user` (`user_id` nullable).
3. **Approvals, Audit Logs & Time Entries → `Restrict` / `SetNull`**
   - Hardened in Part 9 (`Cascade → Restrict`): `HrmsAuditLog.workspace`, `TaskSettingsAuditLog.{workspace,actor}`, `PlatformIntegrationAuditLog.integration`, `ResourceMergeAudit.{workspace,recordType}`, `ApprovalAuditLog.{workspace,actor,request}`, `ApprovalRequest.{workspace,requester}`, `ApprovalDecision.{request,approver}`, `ApprovalSubmission.submittedBy`, `ApprovalComment.author`, `ApprovalDelegation.workspace`, `ApprovalStageApprover.user`, `ApprovalExecutionLog.workspace`, `ClientApproval.{workspace,project}`, `TimeEntry.{task,user}`.
   - Note: `ApprovalAuditLog.request` (`20270206000000_part9_approval_history_restrict`) uses `Restrict` rather than `SetNull` because existing PostgreSQL trigger `approval_audit_logs_immutable` (`BEFORE UPDATE`) rejects FK `ON DELETE SET NULL` updates.
   - Hardened in Part 9 (`Cascade → SetNull`): `ApprovalRequest.task` (`task_id` nullable).

---

## 3. Migration History & Duplicate Timestamp Audit

All `94` historical migration directories (now `96` with `20270205000000_part9_referential_integrity_and_indexes` and `20270206000000_part9_approval_history_restrict`) were audited without renaming, deleting, or altering previously applied migrations:

| Duplicate Prefix | Migration A | Migration B | Dependency Analysis |
|---|---|---|---|
| `20261130180000` | `admin_api_integrations_r2_gmaps` | `saas_platform` | Disjoint tables, `0` cross-FK dependency |
| `20261224000000` | `hrms_workforce_management` | `team_workspace_unification` | Disjoint tables, `0` cross-FK dependency |
| `20261230000000` | `automation_runtime_wallet_holds` | `platform_allowances` | Disjoint tables, `0` cross-FK dependency |
| `20261231000000` | `automation_version_lineage` | `hrms_part05_self_service_admin_analytics` | Disjoint tables, `0` cross-FK dependency |
| `20270101000000` | `automation_studio_governance` | `calendar_google_import` | Disjoint tables, `0` cross-FK dependency |
| `20270110000000` | `hrms_attendance_payroll_deep_integration` | `remove_automations` | Disjoint tables, `0` cross-FK dependency |
| `20270119000000` | `notification_command_center` | `whatsapp_inbound_events` | Disjoint tables, `0` cross-FK dependency |

- Clean-database `prisma migrate deploy` applied all `96/96` migrations cleanly.
- CI enforcement added via `backend/src/scripts/check-migrations.ts` (`npm run db:check-migrations`) and `.github/workflows/backend-ci.yml`:
  - Locks the 7 historical duplicate pairs as an immutable allowlist and rejects any new duplicate timestamp or backwards ordering.
  - Enforces non-destructive policy markers (`-- @allow-destructive:`) for new migrations.
  - Verifies clean database deployment, representative database upgrade path, and schema drift (`prisma migrate diff` filtered only against documented raw-SQL PG extensions such as composite tenant FKs, BRIN/GIN/partial indexes, and immutability triggers).

---

## 4. PostgreSQL Performance, Indexes & Connection Budgeting

### Measured Findings (`tms_merge_e2e_test`, 245,601 `attendance_records`, 8,056 `tasks`, 13,819 `hrms_leave_ledgers`)
- **N+1 & Unbounded Query Fixes**:
  - `CentralWalletService.reconcile()`: eliminated per-wallet `walletTransaction.groupBy` and per-hold `walletTransaction.findMany` N+1 loops (replaced with single `groupBy(['walletId', 'direction'])` + batched `OR` fetch).
  - `AutomationRuntimeService.fireSchedules()` & `sweepDueDates()`: eliminated sequential N+1 `automationRuleVersion.findUnique` loops (batched `findMany` + `Map`), bounded `sweepDueDates()` rule scan (`take: 200`), and aligned task filter (`archivedAt: null` → `isArchived: false`) to use existing composite index `tasks_workspace_id_deleted_at_is_archived_due_date_idx`.
  - `HrmsPayrollRunsService.getDashboardOverview()`: replaced `hrmsLoanAdvance.findMany` JS reduction with SQL `aggregate({ _sum: { outstandingBalance: true } })` and narrowed `hrmsPayrollRunItem.findMany` column projection (`select`).
  - `OperationsService.overview()` & telemetry: moved active user (`COUNT(DISTINCT user_id)`) & churn computations to direct SQL aggregation instead of hydrating distinct rows into Node memory.
- **Measured Index Changes**:
  - Added `sessions_last_activity_at_idx`, `audit_logs_workspace_id_resource_type_created_at_idx`, `audit_logs_workspace_id_user_id_created_at_idx`, `notification_deliveries_status_next_retry_at_idx`, `notification_deliveries_status_locked_at_idx`, and partial active-queue indexes `notification_deliveries_active_queue_idx` & `outbox_events_active_pending_idx`.
  - Removed 13 confirmed redundant duplicate/single-column-unique indexes (`attendance_records_workspace_id_date_idx`, `hrms_employee_availability_workspace_id_employee_id_idx`, `report_exports_download_token_idx`, `users_email_idx`, `users_phone_number_idx`, and 8 truncated duplicate raw-SQL index twins) to reduce write amplification without losing query coverage.

### Before / After PostgreSQL 16 Benchmark (`task_management_part9_clean_test`, synthetic seeded dataset)
Seeded dataset: `25,000` `sessions`, `60,000` `audit_logs`, `40,000` `notification_deliveries` (`200` `PENDING`), `40,000` `outbox_events` (`200` `PENDING`), `15,000` `tasks`:

| Query / Path | Before (Buffers / Time) | After (Buffers / Time) | Observed Improvement |
|---|---|---|---|
| `sessions` 30d active users count | `357` shared buffers / `2.702 ms` | `10` shared buffers / `0.505 ms` | **97.2% fewer buffers / 5.3x faster** |
| `audit_logs` workspace + `resourceType` | `741` shared buffers / `3.359 ms` | `5` shared buffers / `0.023 ms` | **99.3% fewer buffers / 146x faster** |
| `tasks` overdue sweep (`is_archived = false`) | `595` shared buffers / `2.947 ms` | `5` shared buffers / `0.024 ms` | **99.2% fewer buffers / 123x faster** |
| `notification_deliveries` partial active queue | `303,104` B full B-tree (`303 KB`) | `16,384` B partial index (`16 KB`) | **18.5x smaller queue index** (`DELIVERED` excluded) |
| `outbox_events` partial active `PENDING` queue | — | `16,384` B partial index (`16 KB`, `5` buffers, `0.053 ms`) | **Constant queue index footprint** |

### Connection Budget Calculation (Single PG 16 Node, `max_connections = 100`)

Measured E2E validation (`inventory-core-engine-postgres.e2e-spec.ts` concurrent transfer & weighted-average stock suites) demonstrated that a `10`-connection pool starved parallel `$transaction` + middleware requests under 12-way burst concurrency, whereas `20–25` connections resolved all concurrent transactions cleanly. Default control-plane pooling is therefore sized at `DB_POOL_SIZE=20` (`25` in dev/test, `DB_POOL_TIMEOUT_SECONDS=15`):

| Consumer | Formula / Allocation | Connection Budget |
|---|---|---|
| PostgreSQL superuser reserve | Reserved by `superuser_reserved_connections` | `3` |
| Control-plane API instance (`DB_POOL_SIZE=20`) | `1` steady instance × `20` connections | `20` |
| Rolling deployment overlap headroom | Temporary 2nd instance during cutover × `20` | `+20` (`40` peak API) |
| External DB Registry Manager (`DB_REGISTRY_MAX_CLIENTS=8`) | Target DB probes (only used for external DBs) | `0–8` against control plane |
| Scheduled scripts (`backup-to-r2.js` / `pg_dump` / `prisma migrate deploy`) | Short-lived admin/backup sessions | `4` |
| Operator troubleshooting / ad-hoc admin headroom | Interactive sessions | `6` |
| **Total Steady / Peak Control-Plane Budget** | `20 + 4` steady (`40 + 10` deploy+admin peak) vs `97` non-superuser limit | **`24` steady (`24.7%`) / `50` peak (`51.5%`)** |

**Scaling & Pooling Evaluation**:
- Explicit Prisma bounds (`DB_POOL_SIZE=20`, `DB_POOL_TIMEOUT_SECONDS=15`, `DB_CONNECT_TIMEOUT_SECONDS=10`) keep steady + deploy-overlap footprint within `51.5%` of PG `max_connections = 100` while giving single-instance concurrent `$transaction` bursts zero pool starvation.
- **External Pooling (PgBouncer)**: Not needed on the current single-VPS 1-container deployment; recommended trigger is `>= 3` horizontally scaled API replicas (`3 × 20 = 60` steady / `80` deploy overlap) OR sustained pool utilization `> 60%` of `max_connections` (requires `pgbouncer=true` transaction mode without session advisory locks on pooled backend traffic, keeping `pg_advisory_*` worker leases pinned to direct connections).
- **Read Replicas / Partitioning**: Evaluated as unnecessary until sustained table sizes surpass `> 10M` rows on `location_points` (already BRIN-indexed by `recorded_at`) or `attendance_records` / `audit_logs`, at which point monthly range partitioning + replica routing (already scaffolded in `DatabaseRegistryService`) can be introduced incrementally.

---

## 5. Disaster Recovery RPO / RTO Targets & PITR Evaluation

- **Current Targets**:
  - **RPO**: `24 hours` for scheduled daily `02:30 IST` encrypted R2 backups (`pre-deploy` snapshots push deploy-time RPO to `0` prior to schema/release changes).
  - **RTO**: `30–45 minutes` for full database + residual uploads + server config restore onto a fresh host (`pg_restore` + `r2` verification + env secrets restore from operator password manager).
- **PITR Evaluation**: Base `postgres:16-alpine` compose deployment uses nightly `pg_dump -Fc` + R2 AES-256-GCM encryption without continuous WAL archiving (`archive_mode = on` / WAL-G). Moving to sub-hour RPO requires enabling continuous WAL archiving to a dedicated WAL prefix in R2 and testing `recovery_target_time` drills in an isolated container; documented as a future Phase 2 DR upgrade once workload RPO requires `< 24h`.
