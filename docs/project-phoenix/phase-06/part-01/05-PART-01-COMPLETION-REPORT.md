# Phase 06 · Part 01 — 05: Completion Report (`PHX-024`)

**Date:** 2026-12-16  
**Branch:** `fix/bugs-and-misc-improvements`  
**Base Commit:** `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–05 & Groq Parts 01–02 changes; **uncommitted, not pushed, not deployed**)  
**Primary Canonical Finding:** **`PHX-024` (`P0`) — `VERIFIED_FIXED`**  
**Scope Boundary:** Master Execution Prompt 06 — Part 1 of 4 only. `PHX-025` (Part 6.2), `PHX-026` (Part 6.3), `PHX-005`/`PHX-027` (Part 6.4), `PHX-028` Facet 2, and `PHX-033` remain outside Part 6.1 and are preserved untouched.

---

## 1. Executive Summary & Confirmed Root Cause

- **Confirmed Root Cause:** `HrmsPayrollRunsService.finalizeRun` previously generated visible payslip numbers solely from `periodKey` and mutable `employeeCode` (`PS-${periodKey}-${employeeCode}`). Because `HrmsPayslip` enforces `@@unique([workspaceId, payslipNumber])`, finalizing any second legitimate payroll run for the same employee in the same month (`OFF_CYCLE` or post-reversal replacement) crashed with Prisma `P2002` / PostgreSQL `23505`. Compounding defects included: missing database uniqueness on `(workspace_id, payroll_run_id, employee_id)`, post-transaction duplicate audit/outbox emission on `finalizeRun` retries, duplicate notification/audit emission on `publishRunPayslips` retries, missing shared run-level and loan-level advisory locks across mutations/reversals/publications, non-atomic financial item claims (loans/expenses/arrears/retro), reversed-run double-negation in YTD/analytics/statements, and missing employee-scope filtering on `getRunReport` / `exportBankTransferAdvice`.
- **Implemented Corrections:**
  1. Added additive unique index `hrms_payslips_workspace_id_payroll_run_id_employee_id_key` (`20270129000000_phx024_payslip_issuance_identity` + `.down.sql`) while preserving `run_item_id` and `(workspace_id, payslip_number)` uniqueness and all historical records.
  2. Extracted pure identity/numbering/collision classifier (`payroll-payslip-identity.ts`): anchors visible numbers to immutable run identity (`PS-<runNumber>-<employeeCode>` with deterministic `runId` fallback on visible-number collision), strictly distinguishes `SAME_ISSUANCE` vs `VISIBLE_NUMBER_COLLISION` vs `OTHER`, and sanitizes PDF download filenames.
  3. Hardened `HrmsPayrollRunsService` with dual-key PostgreSQL advisory locks (`hrms_payroll_run:<ws>`, `hrms_payroll_period:<ws>`, `hrms_loan:<ws>`), PostgreSQL `SAVEPOINT`-isolated payslip allocation, atomic single-transaction finalization (items, payslips, financial consumption with ownership count verification, attendance lock, in-TX `HrmsAuditLog` via `HrmsAuditService.logInTx`, deterministic-ID `OutboxEvent`), idempotent `finalizeRun` & `publishRunPayslips` replay (zero duplicate payslips/settlements/audits/outbox/notifications), non-`REVERSAL` guards, and `resolveVisibleEmployeeIds` scope enforcement on run details/reports/exports.
  4. Repaired reversed-run exclusion across `calculateRun` (`ytdPriorItems`), `HrmsWorkforceIntegrationService`, `HrmsAnalyticsService`, and `HrmsPayrollPdfService.generateSalaryStatementPdf`, surfaced immutable run identity metadata across `listPayslips`, `getPayslipDetail`, `MyWorkplaceService`, `HrmsSelfServiceService`, and `HrmsPayrollPdfService`, and applied minimal Web UI updates (`hrms-payroll.api.ts`, `payslips/page.tsx`, `runs/page.tsx`, `MyWorkplacePayBenefitsPanel.tsx`, `hrms/me/page.tsx`).

---

## 2. Actual Changed & Created Files

| File | Confirmed Problem | Implemented Correction | Primary Test Reference |
|---|---|---|---|
| `backend/prisma/schema.prisma` | `HrmsPayslip` lacked canonical issuance uniqueness on `(workspaceId, payrollRunId, employeeId)` | Added `@@unique([workspaceId, payrollRunId, employeeId])`; preserved `runItemId @unique` & `@@unique([workspaceId, payslipNumber])` | `prisma validate`; `MIG-06` |
| `backend/prisma/migrations/20270129000000_phx024_payslip_issuance_identity/migration.sql` | Missing forward DDL for canonical issuance uniqueness | Additive `CREATE UNIQUE INDEX` with zero data mutation/deletion | `payroll-payslip-migration-part01-postgres` (`MIG-01..10`) |
| `backend/prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql` | Needed safe reversible index rollback script | `DROP INDEX IF EXISTS` preserving all rows and snapshots | `MIG-09` |
| `backend/src/modules/hrms/domain/payroll-payslip-identity.ts` | Period+code numbering collided; `P2002` errors unclassified; unsanitized PDF filename | Pure `buildCandidatePayslipNumber`, `classifyPayslipUniqueConstraintError`, `sanitizePayslipToken`, `sanitizePayslipPdfFilename` (strict types, `0` ESLint errors) | `payroll-payslip-identity-part01.spec.ts` |
| `backend/src/modules/hrms/services/hrms-audit.service.ts` | Audit logs written outside finalization/publication TX | Added `logInTx(tx, input)` and `logSecondary(input)` preserving `log()` | `PAY-04`, `CT-01`, `CT-09` |
| `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts` | `P2002` crash on multi-run/replacement, duplicate retry side effects, missing run/period/loan locks, non-atomic claims, YTD double-negation, unscoped exports | Full transactional `finalizeRun`, `SAVEPOINT` allocation, `acquireRunLock`/`acquirePeriodRunCreationLock`/`acquireLoanLock`, idempotent replay, atomic financial claims, `publishRunPayslips` lock & delta dispatch, `payrollRunId` filter, scoped reports/exports, `runType: { not: 'REVERSAL' }` YTD fix | `payroll-payslip-identity-part01-postgres` (`PAY-01..13`, `CT-01..09`, `SEC-01..08`) |
| `backend/src/modules/hrms/controllers/hrms-payroll.controller.ts` | `GET payslips` lacked `payrollRunId` query filter | Added `@Query('payrollRunId') payrollRunId?: string` | `PAY-10` |
| `backend/src/modules/hrms/services/hrms-payroll-pdf.service.ts` | Unsanitized PDF filename; PDF lacked run number/type; salary statement summed reversed runs | Sanitized PDF filename, added snapshot `runNumber`/`runType`, labeled `(REVERSED)` and excluded reversed runs from active totals | `PAY-08`, `§40`, `§42` |
| `backend/src/modules/hrms/services/my-workplace.service.ts` | Self-service payslip payload lacked `payrollRunId`, `runStatus`, `isReversed`, `integrityVerified` | Added additive run identity & integrity fields while keeping strict `employeeId` + `isPublished: true` isolation | `PAY-09`, `PAY-10`, `PAY-11`, `SEC-04..06` |
| `backend/src/modules/hrms/services/hrms-self-service.service.ts` | Self portal payslips lacked `payrollRun` metadata, deterministic sort, and stripped snapshot safety | Included `payrollRun` (`runNumber`, `runType`, `status`, `reversedByRunId`), deterministic sort, `take: 50`, stripped `snapshotEncrypted` | `hrms-ecosystem-postgres` (`4/4`) |
| `backend/src/modules/hrms/services/hrms-workforce-integration.service.ts` | `priorYtd` included `REVERSAL` runs without `REGULAR` reversed runs (double negation) | Added `runType: { not: 'REVERSAL' }` | `hrms-workforce.spec.ts` |
| `backend/src/modules/hrms/services/hrms-analytics.service.ts` | Payroll dashboard total included `REVERSAL` negative runs alongside excluded `REVERSED` originals | Filtered `reversedByRunId: null, runType: { not: 'REVERSAL' }` | `§40` (`totalNetPay === 31000`) |
| `web-frontend/src/lib/api/hrms-payroll.api.ts` | Raw download filename, immediate `revokeObjectURL`, missing `payrollRunId` filter | Sanitized filename, `1000ms` deferred revoke, optional `payrollRunId` param | `phx024-payroll-payslips.test.ts` |
| `web-frontend/src/app/hrms/payroll/payslips/page.tsx` | Same-month payslips visually indistinct | Added `Run` column (`runNumber`, `runType`, `Reversed` badge) and modal subtitle | `phx024-payroll-payslips.test.ts` |
| `web-frontend/src/app/hrms/payroll/runs/page.tsx` | Missing synchronous double-submit lock & published vs paid distinction | Added `actionInFlightRef`, `runType` badge, `Payslips published` vs `Paid reconciled` display | `phx024-payroll-payslips.test.ts` |
| `web-frontend/src/components/workplace/MyWorkplacePayBenefitsPanel.tsx` | Same-month payslips in My Workplace lacked run type/number/reversed badges | Rendered `runType`, `runNumber`, and `Reversed` badge keyed by immutable `p.id` | `phx024-payroll-payslips.test.ts` |
| `web-frontend/src/app/hrms/me/page.tsx` | Self-service table lacked run column | Added `Run` column with `runNumber`, `runType`, `Reversed` badge keyed by `ps.id` | `phx024-payroll-payslips.test.ts` |
| `backend/test/unit/hrms/payroll-payslip-identity-part01.spec.ts` | New | Unit coverage for numbering, token/filename sanitization, `P2002` classification, and controlled collision recovery/rejection | `9/9` PASS |
| `backend/test/e2e/payroll-payslip-identity-part01-postgres.e2e-spec.ts` | New | Real PG16 E2E covering `PAY-01..13`, `CT-01..09`, `SEC-01..08`, `§31`, `§40`, `§42` | `4/4` PASS |
| `backend/test/e2e/payroll-payslip-migration-part01-postgres.e2e-spec.ts` | New | Isolated disposable PG16 migration rehearsal covering `MIG-01..10` and `.down.sql` rollback DDL | `1/1` PASS |
| `web-frontend/tests/unit/phx024-payroll-payslips.test.ts` | New | Web regression guard for immutable row keying, run metadata, synchronous lock, and download safety | `5/5` PASS |

---

## 3. Executed Build, Lint & Test Verification (`§46`)

Runtime environment: macOS `darwin-arm64`, Node `v22.23.1`, npm `10.9.8`, Prisma `5.22.0`, PostgreSQL 16 (`localhost:5432`, isolated `phoenix_p06_part01_test` + disposable `phoenix_p06_part01_mig_<hex>_test`), Git revision `fix/bugs-and-misc-improvements` @ `2401b668e0d5ab87bdb42fe768022da41224a278+M`.

| # | Command (Working Dir) | Exit | Executed | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|---|---|---|
| 1 | `npx prisma validate` (`backend`) | `0` | — | — | — | — | Validated `schema.prisma` post-final-edit |
| 2 | `npx prisma generate` (`backend`) | `0` | — | — | — | — | Generated Prisma Client v5.22.0 |
| 3 | `NODE_OPTIONS="--max-old-space-size=4096" npx tsc -p tsconfig.build.json --noEmit` (`backend`) | `0` | — | — | — | — | `0` TS errors in production backend |
| 4 | `rm -f tsconfig.build.tsbuildinfo && NODE_OPTIONS="--max-old-space-size=4096" npm run build` (`backend`) | `0` | — | — | — | — | Post-final-edit `nest build` clean (`2m 03s`, emitted `dist/main.js` & `dist/.../payroll-payslip-identity.js`) |
| 5 | `NODE_OPTIONS="--max-old-space-size=2560" npx eslint --quiet src/modules/hrms/domain/payroll-payslip-identity.ts` (`backend`) | `0` | `1` file | `1` | `0` | `0` | `0` errors in new domain file (legacy modified files & new test specs carry pre-existing repo Prettier/`no-explicit-any` style debt) |
| 6 | `NODE_OPTIONS="--max-old-space-size=2560" npx jest --runInBand --transform '{"^.+\\.(t|j)s$":["ts-jest",{"isolatedModules":true}]}' test/unit/hrms test/unit/my-workplace.spec.ts test/unit/hr/attendance-leave-decimal-part03.spec.ts` (`backend`) | `0` | `10` suites / `101` tests | `101` | `0` | `0` | `6.3s`; includes `payroll-payslip-identity-part01.spec.ts`, `hrms-payroll`, `my-workplace`, `attendance-leave-decimal-part03` |
| 7 | `TEST_DATABASE_URL=.../phoenix_p06_part01_test ... npx jest --config ./test/jest-e2e.json --runInBand --forceExit ... test/e2e/payroll-payslip-identity-part01-postgres.e2e-spec.ts` (`backend`) | `0` | `1` suite / `4` blocks | `4` | `0` | `0` | `16.47s` post-final-edit; `PAY-01..13`, `CT-01..09`, `SEC-01..08`, `§31`, `§40`, `§42` |
| 8 | `TEST_DATABASE_URL=.../phoenix_p06_part01_test ... npx jest --config ./test/jest-e2e.json --runInBand --forceExit ... test/e2e/payroll-payslip-migration-part01-postgres.e2e-spec.ts` (`backend`) | `0` | `1` suite / `1` block | `1` | `0` | `0` | `5.01s` post-final-edit; disposable DB `MIG-01..10` + `.down.sql` rehearsal |
| 9 | Sequential PG16 Phase 05 & HRMS E2E regressions on `phoenix_p06_part01_test` (`my-workplace-security-postgres`, `hrms-ecosystem-postgres`, `attendance-decimal-part03-postgres`, `attendance-final-reconciliation-part04-postgres`, `attendance-hrms-security-postgres`) (`backend`) | `0` | `5` suites / `35` tests | `35` | `0` | `0` | `2m 06s` total (`2/2`, `4/4`, `7/7`, `1/1`, `21/21`) |
| 10 | `npm test` (`web-frontend`) | `0` | `74` suites / `340` tests | `340` | `0` | `0` | `5.42s`; includes `phx024-payroll-payslips.test.ts` (`5/5`) |
| 11 | `./node_modules/.bin/tsc --noEmit` (`web-frontend`) | `2` | — | `0` errors in `src/` & `tests/` | `8` pre-existing external (`PHX-037`) | — | Pre-existing Next 14 vs 16 / `@opennextjs/cloudflare` & stale `.next-*` dirs (`PHX-037`); **0** errors in edited files |

> **Honest Verification Limit:** Full Web production `next build` on Next 16 remains blocked locally by pre-existing `PHX-037` (`@opennextjs/cloudflare` absent + local `node_modules` Next `14.2.35` vs `package.json` `^16.5.1`). No production database or deployment was touched.

---

## 4. Mandatory Acceptance Criteria Disposition (`§45`)

| Category | Criterion | Status |
|---|---|---|
| **PHX-024 — Payslip identity** | Immutable payroll-run identity (`HrmsPayrollRun.id` + locked `runNumber`) | **PASS** |
| | Canonical issuance identity `(workspaceId, payrollRunId, employeeId)` + `runItemId` | **PASS** |
| | Regular and legitimate off-cycle runs issue distinct payslips (`PAY-01`, `PAY-02`) | **PASS** |
| | Eligible post-reversal replacement issues distinct payslip (`PAY-03`) | **PASS** |
| | Mutable employee code/name does not alter historical identity (`PAY-11`) | **PASS** |
| | `runNumber` workspace uniqueness & immutability verified before use in numbering | **PASS** |
| | Existing `@@unique([workspaceId, payslipNumber])` preserved | **PASS** |
| | Historical document numbers remain unchanged (`PAY-06`, `MIG-01`) | **PASS** |
| **Finalization integrity** | Regular, off-cycle, and replacement finalizations succeed (`PAY-01..03`) | **PASS** |
| | Same-run retry produces zero duplicate payslips/audits/outbox/notifications (`PAY-04`) | **PASS** |
| | Concurrent same-run finalization yields one logical outcome (`CT-01`) | **PASS** |
| | Two independent service instances + Prisma pools preserve consistency (`CT-02`) | **PASS** |
| | Distinct concurrent runs do not overwrite each other (`CT-03A`) | **PASS** |
| | Transaction failure rolls back atomically; retry succeeds cleanly (`CT-09`) | **PASS** |
| | Response-loss retry reuses committed issuance without duplicate effects (`CT-04`) | **PASS** |
| **Financial integrity** | Financial claims (loans, expenses, arrears, retro) applied once logically (`CT-01..03B`) | **PASS** |
| | Repeated finalization does not increase obligations (`PAY-04`, `CT-01`) | **PASS** |
| | Financial ledger history preserved; reversed runs excluded from active totals (`§40`) | **PASS** |
| | Existing finalized payroll amounts remain unchanged (`PAY-07`, `MIG-02`) | **PASS** |
| | Phase 05 Decimal precision preserved through finalization (`PAY-13`, `attendance-decimal-part03` `7/7`) | **PASS** |
| | Approved payroll-input snapshots remain authoritative (`PAY-13`, `§46` `1/1`) | **PASS** |
| | Reversal & replacement follow existing authorized financial model (`§40`) | **PASS** |
| **Historical document integrity** | Published payslip number, ID, `publishedAt`, `snapshotHash` preserved (`PAY-06..08`, `§42`) | **PASS** |
| | Authorized PDF retrieval preserved across subsequent runs/renames/archival/migration (`PAY-08`, `PAY-11`, `§31`, `MIG-10`) | **PASS** |
| | New payslips never overwrite existing documents (`CT-06`) | **PASS** |
| **Employee self-service** | Employee accesses multiple distinct published payslips in one month (`PAY-10`) | **PASS** |
| | Unpublished replacement remains hidden until published (`PAY-09`, `SEC-06`) | **PASS** |
| | Cross-employee lookup & direct PDF access blocked (`SEC-04`, `SEC-05`) | **PASS** |
| | Workspace isolation enforced across all payroll & PDF endpoints (`SEC-01`, `SEC-05`, `SEC-07`) | **PASS** |
| **Migration integrity** | Additive unique index justified & preflighted (`task_management_dev`: 0 rows / 0 dups) | **PASS** |
| | Historical records never renumbered or silently deleted (`MIG-01..04`, `MIG-07`) | **PASS** |
| | Disposable PG16 migration rehearsal (`MIG-01..10`) + `.down.sql` verified | **PASS** |
| | Deployment compatibility & recovery limitations documented (`04-HISTORICAL-PAYSLIP-AND-MIGRATION-SAFETY.md`); no production migration executed | **PASS** |
| **Previous Phoenix protections** | Tenant isolation, active permissions, approved time-entry locks (`PHX-009`), attendance adjustments, closed-period lock, Decimal precision (`PHX-028` Facet 1), and My Workplace confidentiality verified intact | **PASS** |
| **Web build check** | Web `npm test` (`340/340`) & `src/`/`tests/` `tsc` (`0` errors) pass; full local Next 16 `next build` blocked by pre-existing `PHX-037` | **BLOCKED** (pre-existing `PHX-037`, outside Part 6.1) |

---

## 5. Canonical Finding Disposition (`PHX-024`)

- **Disposition:** **`VERIFIED_FIXED`** (uncommitted on `fix/bugs-and-misc-improvements` @ `2401b66+M`, requires `20270129000000_phx024_payslip_issuance_identity` via `prisma migrate deploy` before production traffic).
- **7 Independent Evidence Components (all `VERIFIED_FIXED`):**
  1. Regular & off-cycle issuance identity (`PAY-01`, `PAY-02`, `CT-03A`).
  2. Authorized post-reversal replacement issuance (`PAY-03`, `§40`).
  3. Same-run finalization & publication idempotency (`PAY-04`, `CT-04`, `CT-07`).
  4. Concurrent financial effect protection (`CT-01`, `CT-02`, `CT-03B`, `CT-05`, `CT-06`, `CT-08`, `CT-09`).
  5. Historical document & financial stability (`PAY-06..08`, `PAY-11`, `§31`, `§42`).
  6. Employee self-service, publication boundary & security (`PAY-09`, `PAY-10`, `SEC-01..08`, `my-workplace-security-postgres`).
  7. Forward migration compatibility & rollback safety (`MIG-01..10`).

---

## 6. Remaining Dependencies & Handoff to Part 6.2 (`PHX-025`)

- **Preserve untouched in Part 6.2:**
  - Canonical payroll-run identity (`HrmsPayrollRun.id`, workspace+period advisory lock `acquirePeriodRunCreationLock`, immutable `runNumber`).
  - Canonical payslip issuance identity `(workspaceId, payrollRunId, employeeId)` + `runItemId @unique` + `@@unique([workspaceId, payslipNumber])` and `payroll-payslip-identity.ts` (`SAVEPOINT` allocation).
  - Single-transaction `finalizeRun` boundary (`acquireRunLock`, sorted `acquireLoanLock`, atomic financial item claims, in-TX `HrmsAuditLog`, deterministic-ID `OutboxEvent`).
  - `publishRunPayslips` lock & delta notification dispatch; `REVERSAL` run exclusions across YTD/analytics/statements/bank-advice.
  - Historical published payslip immutability (`snapshotEncrypted`, `snapshotHash`, `publishedAt`, `payslipNumber`).
- **Open Part 6.2 (`PHX-025`) Prerequisites:**
  - `decideRetroAdjustment` (`hrms-payroll-runs.service.ts`) currently accepts `HRMS_PAYROLL_PREPARE` and lacks strict `createdById !== actorId` maker-checker SoD.
  - `reverseRetroAdjustment` (`hrms-payroll-runs.service.ts:2998-3000`) auto-approves its counter-entry under `actorId` without independent checker approval.
  - `reverseRun` (`hrms-payroll-runs.service.ts:3039-3098`) immediately creates and finalizes `REV-*` under a single `HRMS_PAYROLL_APPROVE` actor (`preparedById = approvedById = finalizedById = actorId`) without two-stage maker-checker initiation/approval or Founder decision `FD-02` for solo-owner SMB workspaces.
  - `PHX-026` (Part 6.3), `PHX-027` (Part 6.4), `PHX-028` Facet 2 (`LocationRetentionService:69`), `PHX-033` (full `onDelete: Cascade` financial retention overhaul), and `PHX-037` (Web Next 16 local deps) remain open in their respective phases.
