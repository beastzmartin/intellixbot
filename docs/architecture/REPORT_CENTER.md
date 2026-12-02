# Report Center

Generated reports: a builder, a background worker, immutable snapshots, CSV/XLSX files and sharing that never widens access. Live analytics (`/reports/analytics`, `ReportsService`) is the earlier module and stays separate.

Code: `backend/src/modules/reports/center/`, `web-frontend/src/components/reports/center/`. Migration: `20261202000000_report_center` (additive; rollback statements inside).

## Flow
1. `POST /workspaces/:w/generated-reports` with `{ config, idempotencyKey }`. `parseReportConfig` reads every field; unknown keys are refused.
2. `ReportScopeService.actor` resolves the person: membership, uncached `can()` checks, data scopes, departments, projects.
3. `ReportQueryService.plan` checks ids, columns and type, and builds one parameterised query. Preview and generation share it.
4. A report and a job row are written in one transaction. Relative periods become fixed instants here.
5. `ReportWorkerService` leases jobs from PostgreSQL (`FOR UPDATE SKIP LOCKED`, lock token, heartbeat). It resolves the actor again, writes rows and file in batches, stores and verifies the file, then completes in a transaction fenced by the lock token.
6. Failures retry with exponential delay; denied, too large and timed out do not. A stopped worker's job is taken over when its lease ends.

## Registries
- `report-types.registry.ts`: a type is an entry (row source, modes, dates, recommended columns).
- `report-columns.registry.ts`: key, label, group, type, sources, permission, client visibility, `needs` (what to load), value.
- A new row source needs one case in `sourceSql` and one in `records`.

## Meaning
- **Private task**: no project, department or client request, and nobody involved except its creator (`PRIVATE_TASK`). Excluded by default; only the creator can include their own, which forces a private report (also a database CHECK). Nobody else can open, list, count, audit or download it.
- **Private project**: needs ownership or membership, also for the workspace owner.
- **Personal scope**: `reports.view_own` without `reports.create` + `reports.view`.
- **Overdue**: unfinished and past due. **Completed late**: finished after the due date.
- **Time**: seconds. Rejected, deleted and unfinished sessions do not count; overlapping timers of one person on one task count once; manual entries count in full; nothing recorded is empty, not zero. People with OWN time scope see only their own sessions.
- **Rows**: one per task, occurrence, recurrence rule, session, approval request or attempt. Approval reports cover task approvals.
- **Sharing**: every snapshot row and column is checked against each recipient, on share and again on every list, open and download. A creator whose access narrowed must generate again.

## Permissions
`reports.view_own`, `view`, `create`, `view_employee`, `export`, `export_csv`, `export_xlsx`, `share`, `rename`, `regenerate`, `cancel`, `retry`, `archive`, `delete`, `manage_templates`, `manage_settings`, `view_audit_logs`, `manage`. Department, project and workspace reporting is the scope of `reports.view`, as everywhere else in this application. Team access has a new section "My reports" (on by default); "Reports" still controls workspace reporting.

Clients: own projects with `viewSharedTasks`, client-visible tasks, client-safe columns, always private (`/client-portal/reports`).

## Files
`PlatformStorageService.storeGeneratedFile` (local private folder or R2): random key under the workspace, verified by size, SHA-256 kept. `/files/assets` refuses them. Downloads need the session and a link bound to person, report and file (5 minutes). Retention per workspace (default 30 days); maintenance every 5 minutes removes expired, deleted and orphaned files.

## Live pages and figures (Part 02)
- `POST /workspaces/:w/report-insights/query/:view` and `/query/drill`, with the same configuration, scope and privacy rules as a report.
- `report-metrics.ts` defines every task state; `report-facts.service.ts` reads one moment; `report-insights.service.ts` builds pages, summaries of generated reports and totals reports.
- **Completion rate**: completed ÷ all except cancelled. **On-time rate**: on or before the deadline ÷ completed with a deadline. **Variance**: recorded minus estimated, tasks with both. **Approval time**: decision minus submission of the same attempt. **Recurring rate**: completed ÷ generated except cancelled occurrences. No denominator is "Not available".
- **Capacity**: open estimates ÷ saved working calendar of a bounded period; otherwise not shown. There is no score or ranking.
- Totals reports are shared only with people who see all tasks and every project in them. Reports with time totals need more than "own sessions".
- PDF: `report-pdf.ts` (`PdfWriter` + `generateUnicodeReportPdfBuffer`); 28 curated SIL `OFL-1.1` fonts bundled in `backend/assets/fonts/` (`Intl.Segmenter` grapheme wrapping, `AnekGurmukhi`/`AnekMalayalam` GPOS safety, RTL bracket mirroring, LTR Eastern Arabic numeral preservation, emoji cluster glyph matching, detailed up to `REPORT_PDF_MAX_ROWS`; wide tables continue with the first column repeated). Also powers legacy PDF exports (`report-export.helper.ts`, `reports.service.ts`) and billing invoice PDFs (`portal.service.ts`) with dynamic `PlatformSettingsService` website branding (`branding.appName`, default `IntellixBot`).

## Deployment
Run the migration, restart (seeds permissions). The worker runs inside the API process; with several instances set `REPORT_WORKER_ENABLED=false` where it should not run. Variables: `backend/.env.example`.

## Tests
`test/e2e/report-center.e2e-spec.ts`, `test/e2e/report-insights.e2e-spec.ts`, `test/e2e/report-audit-branding.e2e-spec.ts` (PostgreSQL), `test/unit/report-center.spec.ts`, `test/unit/advanced-reports.spec.ts`, `web-frontend/tests/unit/report-center.test.ts`, `web-frontend/tests/unit/advanced-reports.test.ts`.


## Part 02 Hardening (2026-12-02)
- **Analytics & Timezone Parity**: Unified legacy `ReportQueryEngineService` onto shared `resolvePeriod`, `sumTime`, `within(scopeInfo, ...)`, zero-denominator `null` rates, strict 15-preset DTO `@IsIn(REPORT_DATE_PRESETS)` validation, child/grandchild department traversal (`namesOf('DEPARTMENT')`), and real Attendance/Leave aggregation on `/attendance/reports`.
- **Worker Concurrency & Cancellation**: `ReportGenerationService` runs initial cleanup, `stage()`, and every batched `generatedReportRow.createMany` write inside `assertAndExtendInTx` (`SELECT ... FOR UPDATE` on `id`, `lock_token`, `status = 'RUNNING'`) and checks cancellation after storage writes (deleting orphaned stored files); `ReportWorkerService` resets retry rows and `RETRYING` report status inside a single database transaction.
- **Database Indexes & Content Checks**: Migration `20261209000000_report_performance_indexes` adds 4 composite PostgreSQL B-tree indexes across `generated_report_rows`, `generated_reports`, and `tasks`. `ReportAccessService.assertContents()` evaluates `DISTINCT project_id` / `subject_user_id` via `Index Only Scan` per `reportId`.
- **Export Security & Streaming Storage**: `ReportsService` enforces per-recipient user-bound `runScheduleNow` permissions, strict `REPORTS_EXPORT[_*]` permissions without `REPORT_MANAGE`/`TASK_EXPORT` bypasses, `PRIVATE` finality, and workspace/creator export download binding. `CloudflareR2Driver` uses `UNSIGNED-PAYLOAD` streaming `fs.createReadStream` / `Readable.fromWeb` uploads and downloads (`0` `fs.promises.readFile` buffering).

## Part 03A / 03B Hardening (2026-12-02)
- **Legacy Sanitization & CORS**: `backend/src/modules/reports/services/report-export.helper.ts` delegates `sanitizeSpreadsheetCell()` to `neutraliseFormula` from `report-exporters.ts` (blocking leading whitespace, tabs, and full-width `＝` formula prefixes), and `backend/src/main.ts` exposes `Content-Disposition` over CORS.
- **Container Fonts & Operations**: `backend/Dockerfile` bundles `assets/` into production containers so SIL `OFL-1.1` fonts remain present alongside `OutboxService` single-flight dispatch (`ProcessPendingEvents`) and runbook guidance in `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.
