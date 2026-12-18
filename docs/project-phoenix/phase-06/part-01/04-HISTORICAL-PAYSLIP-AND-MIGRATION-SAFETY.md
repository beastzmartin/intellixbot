# Phase 06 · Part 01 — 04: Historical Payslip Preservation & Migration Safety

## 1. Historical Published Document Integrity

- **Storage Model**: Payslips are stored as AES-256-GCM encrypted immutable JSON snapshots (`HrmsPayslip.snapshotEncrypted`, keyed by `hrms:<workspaceId>:payroll:payslip:<payslipId>`) with canonical SHA-256 integrity hashes (`HrmsPayslip.snapshotHash`). Branded PDFs are generated on-demand from `snapshotEncrypted` by `HrmsPayrollPdfService.renderPayslipPdfFromRecord` and never read mutable current employee names or codes.
- **Preservation Guarantees**:
  - Historical payslip IDs, visible `payslipNumber` values (including legacy `PS-YYYYMM-EMPCODE`), `payrollRunId`, `employeeId`, `periodKey`, `grossPay`, `totalDeductions`, `netPay`, `publishedAt`, `snapshotEncrypted`, and `snapshotHash` are never overwritten or renumbered by subsequent runs, retries, employee renames (`PAY-11`), employee archival (`§31`), or the schema migration (`MIG-01..04`).
  - Reversed runs preserve their original published payslip for audit/history, flag it with `isReversed: true` / `runStatus: 'REVERSED'`, and exclude reversed amounts from active payable totals in `generateSalaryStatementPdf`, YTD calculations, and `HrmsAnalyticsService.getDashboard`.
  - Full cascade-deletion hardening (`onDelete: Cascade` on `Employee`/`Workspace` financial relations) remains tracked separately under `PHX-033`; archival (`status = RESIGNED/TERMINATED`, `archivedAt`) preserves all historical payslips and authorized PDF retrieval.

---

## 2. Schema Migration Decision & Preflight Analysis

- **Migration**: `backend/prisma/migrations/20270129000000_phx024_payslip_issuance_identity/migration.sql`
- **Rollback**: `backend/prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql`
- **Change**: Adds one additive unique index without altering or deleting any columns or rows:
  ```sql
  CREATE UNIQUE INDEX "hrms_payslips_workspace_id_payroll_run_id_employee_id_key"
    ON "hrms_payslips"("workspace_id", "payroll_run_id", "employee_id");
  ```
- **Preserved Existing Constraints**:
  - `hrms_payslips_run_item_id_key` (`UNIQUE(run_item_id)`) — preserved.
  - `hrms_payslips_workspace_id_payslip_number_key` (`UNIQUE(workspace_id, payslip_number)`) — preserved.
  - `hrms_payslips_workspace_id_employee_id_period_key_idx` — preserved.
- **Read-Only Preflight Audit (Local `task_management_dev`)**:
  - `runs: 0`, `runItems: 0`, `payslips: 0`, duplicate `payslip_number`: `0`, duplicate `(workspace_id, payroll_run_id, employee_id)`: `0`, null FK links: `0`.
- **Production Read-Only Preflight Query (Operator must run before `prisma migrate deploy`)**:
  ```sql
  SELECT workspace_id, payroll_run_id, employee_id, COUNT(*) AS dup_count,
         ARRAY_AGG(id ORDER BY created_at) AS payslip_ids
  FROM hrms_payslips
  GROUP BY workspace_id, payroll_run_id, employee_id
  HAVING COUNT(*) > 1;
  ```
  If this query returns rows, reconcile manually before applying the migration. The migration itself fails closed (`23505`) without silently deleting any historical record.

---

## 3. Disposable PostgreSQL 16 Migration Rehearsal (`payroll-payslip-migration-part01-postgres.e2e-spec.ts`)

Rehearsed on a freshly created, isolated disposable database `phoenix_p06_part01_mig_<hex>_test` (dropped cleanly after verification):

| Test ID | Check | Observed Result |
|---|---|---|
| `MIG-01` | Historical published `PS-202610-EMP-001` survives migration un-renumbered | **PASS** |
| `MIG-02` | Historical `netPay = 25000.00` and `snapshotHash` unchanged | **PASS** |
| `MIG-03` | Historical `employeeId` association intact | **PASS** |
| `MIG-04` | Historical `payrollRunId` association intact | **PASS** |
| `MIG-05` | New post-migration `OFF_CYCLE` run in `2026-10` issues distinct `PS-OC-202610-02-EMP-001` | **PASS** |
| `MIG-06` | Duplicate `(workspace_id, payroll_run_id, employee_id)` insert rejected by PostgreSQL (`23505`) | **PASS** |
| `MIG-07` | Legacy duplicate `(workspace_id, payroll_run_id, employee_id)` detected by preflight query and fails migration without silently deleting any row (`count` stayed `2`) | **PASS** |
| `MIG-08` | Legacy (`PS-202610-EMP-001`) and new (`PS-OC-202610-02-EMP-001`) formats coexist in `listPayslips` & `generatePayslipPdf` | **PASS** |
| `MIG-09` | Zero backfill required (index-only); `.down.sql` drops index cleanly with zero data loss and forward migration re-applies cleanly | **PASS** |
| `MIG-10` | Pre-migration and post-migration PDF retrieval for `PS-202610-EMP-001` succeeds (`%PDF-`, filename unchanged) | **PASS** |

---

## 4. Deployment Ordering & Recovery Limitations

- **Deployment Order**:
  1. Run preflight duplicate query on production (read-only).
  2. Backup production DB (`deploy-backend.sh` automated `pg_dump` to `/opt/intellixbot/backups/`).
  3. Apply forward migration (`npx prisma migrate deploy`) — backward-compatible with old readers/writers since `run_item_id` was already unique per `(payroll_run_id, employee_id)`.
  4. Deploy backend image, verify `/api/v1/health/ready`.
  5. Mirror and deploy `web-frontend/` after backend is live.
- **Recovery Limitation**: Rolling back `.down.sql` drops only the new unique index (zero data loss), but downgrading application code while leaving newly issued same-month multi-run payslips in place would re-introduce `P2002` failures on future same-month runs. No production migration was executed during this task.
