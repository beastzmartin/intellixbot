# Implementation Prompt — Cloudflare R2-only storage, offsite backups, 12-month retention with admin export

> Paste everything below the line into a new coding-agent session opened in this repository
> (`/Users/muzammil/Documents/Task Management System ` — note the trailing space).
> Written 2026-12-10 from a read of the live code and the production database.

---

You are working on Intellix.Bot (NestJS + Prisma + PostgreSQL backend, Next.js web, React Native mobile). Before you change anything, follow `AGENTS.md` §2 Step 1: read `AGENTS.md`, `PROJECT.md`, every file it lists in `.ai/`, `docs/operations/VPS_DEPLOYMENT.md` and `docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`. Other agent sessions may be editing this folder at the same time: run `git status`, do not touch files you did not change, stage your own hunks only, and if the tree is busy work in a git worktree.

## Goal

Build three connected features, in this order, each shippable on its own:

1. **Part A — R2-only file storage.** Every file the product stores goes to Cloudflare R2. Once R2 is configured and set as default, local-disk uploads are switched off: no code path may write user files to the server disk, and there is no silent fallback to local storage.
2. **Part B — Automated offsite backups to R2.** Encrypted daily PostgreSQL backups with rotation, kept in a separate R2 bucket, with a tested restore procedure.
3. **Part C — 12-month data retention with export to workspace admins.** Data older than the retention window is exported per workspace, the workspace owner/admins get an email with a secure download link, and only after that is the data deleted from the live database.

## Facts already established (verify, do not re-discover from scratch)

Production (VPS, Docker project `intellixbot`, database container `intellix-postgres`, measured 2026-12-10):
- Database 771 MB. `attendance_records` = 548 MB (~71%, 247k rows), `notification_deliveries` 34 MB, `outbox_events` 33 MB, `notifications` 30 MB, `tasks` 13 MB (8,058 rows). 1,524 users, 1,403 active workspace memberships, 27 workspaces. Disk: 70 GB free of 117 GB. Uploads volume `intellixbot_uploads` is 76 KB (almost nothing to migrate).
- The only backup today is the `pg_dump` inside `infrastructure/deploy/deploy-backend.sh` (pre-deploy only, newest 10, same server). DEC-237: deploys never reset data.

Storage code:
- `backend/src/modules/integrations/platform-storage.service.ts` — `PlatformStorageService.uploadFile()` picks the provider from `PlatformIntegrationsService.getDefaultStorageProvider()`; drivers `local-storage.driver.ts` and `cloudflare-r2.driver.ts` implement `storage-driver.interface.ts`. Metadata goes to `StoredFileAsset` (`providerKey`, `bucketName`, `storageKey`, `checksum`, `entityType`).
- `platform-integrations.service.ts` `getDefaultStorageProvider()` (~line 1289) **silently returns `LOCAL_STORAGE`** when no default is enabled or the R2 config is incomplete. This is the fallback that must go.
- Direct disk writes that bypass the storage service:
  - `projects/services/project-collaboration.service.ts` (~1265–1300, ~1409–1436): `fs.writeFileSync` into `uploads/projects` when `platformStorage` is absent.
  - `clients/services/client-portal.service.ts` (~659–700): same pattern.
  - `tasks/services/tasks.service.ts` (~8213–8253): `uploadsRoot` + `fs.writeFileSync`; legacy reads at ~8535–8550; default `storageKey` strings `uploads/${id}/...` at ~1009, 1875, 3152, 3649.
  - `reports/center/report-exporters.ts` writes temp files (check they end up in R2 via `storeGeneratedFile` and are cleaned up).
  - `main.ts:187` `fs.writeFileSync` — check what it writes (likely OpenAPI output, probably fine).
- Entity types live in `StoredEntityType` (task attachments, proofs, attendance selfies, HRMS documents/payslips, avatars, logos, reports, payment proofs …).
- R2 streaming already used for reports (DEC-071, `UNSIGNED-PAYLOAD`).

Scheduling and email:
- Background jobs in this codebase use `setInterval` inside services implementing `OnModuleInit`/`OnModuleDestroy`, batched deletes (see `location-intelligence/services/location-retention.service.ts`, `tasks/services/task-evidence-retention.service.ts`). Follow that pattern; make sure only one backend instance runs a job (use a Postgres advisory lock or the existing Redis lock helper if there is one — check).
- DEC-331 sets the house rule for retention: **report-only by default**, destructive mode only via an explicit setting. Follow it.
- Email: find the existing sender (`invitations/services/email.service.ts`, `auth/services/account-notice.service.ts`, notification engine). Platform-level notices use the platform sender; do not use a workspace's own SMTP for this (that is only for automations, DEC-302).
- `exceljs` is already a dependency. There is no zip library and no AWS SDK in `backend/package.json`.

## Rules for this work

- `AGENTS.md` applies in full: server-authoritative, tenant isolation on every query (`workspaceId`), RBAC on every endpoint, RFC 7807 errors, strict TypeScript, no `any` without justification, OpenAPI updates in `contracts/api/`.
- **No new technology without approval.** If you need a package (e.g. a zip/streaming-archive library, `@aws-sdk/client-s3`) or a host tool (`rclone`, `age`), write it in `.ai/DECISIONS.md` as `PROPOSED`, explain why the existing code cannot do it, and stop for the owner's answer. Prefer: Node `crypto` (AES-256-GCM) for encryption, Node `zlib` for gzip, the existing `CloudflareR2Driver` for uploads, `exceljs`/CSV for exports.
- **Never put secrets in the repo or `.ai/` files.** R2 keys and the backup encryption key live only in the server's `backend.env` / Platform Integrations (sealed credentials).
- **Never delete data that has not been exported, verified (checksum + row count) and emailed.** Every deletion is batched, logged to an audit table and reversible only via backup — say so in the UI.
- Do not deploy and do not run destructive commands against production. Hand deploy steps to the owner as a checklist.

## Part A — R2-only storage

1. **Platform setting `storage.localUploadsAllowed`** (Super Admin → Integrations → Storage). Default `true` until R2 is configured; the Super Admin UI turns it `false` when R2 is saved as default. Changing it is audited.
2. **Remove the silent fallback.** In `getDefaultStorageProvider()`: if local uploads are not allowed and R2 is missing, disabled or incomplete, throw a `ServiceUnavailable` Problem Details (`code: STORAGE_PROVIDER_UNAVAILABLE`) instead of returning `LOCAL_STORAGE`. Log it and show a red banner in Super Admin. Uploads fail loudly; they never land on disk.
3. **One write path.** Replace every direct `fs.writeFileSync` upload path listed above with `PlatformStorageService.uploadFile()`. Make `PlatformStorageService` a required dependency in those services (no `if (this.platformStorage) … else disk`). Generated files (reports, payslips, relieving letters, exports from Part C) go through `storeGeneratedFile()`; temp files are deleted in `finally`.
4. **Reads keep working for legacy rows.** Rows with `providerKey = LOCAL_STORAGE` must still be readable until migrated (the local driver stays for reads only). Downloads of private files use short-lived signed URLs or the existing streaming proxy — no public bucket.
5. **Migration command** `npm run storage:migrate-local-to-r2` (backend script): walks `StoredFileAsset` + task/project attachment tables where provider is local, uploads each file to R2 under the same scoped key scheme, verifies SHA-256, updates `providerKey`/`bucketName`/`storageKey` in one transaction per file, is idempotent and resumable, has `--dry-run` (default) and `--apply`, and prints a summary (migrated / skipped / missing-on-disk / failed). Missing files are reported, never invented.
6. **Health check**: `GET /health/storage` (admin-only) does a small put/head/delete on R2 and reports latency.
7. **Mobile and web**: upload errors with `STORAGE_PROVIDER_UNAVAILABLE` show "File uploads are temporarily unavailable" instead of a generic error.
8. **Tests**: unit tests for provider selection (R2 default, R2 incomplete + local disallowed → error, local allowed → local), a test that greps/asserts no `writeFileSync` upload path remains outside the local driver, migration script dry-run/apply on a test DB.

## Part B — Encrypted offsite database backups to R2

1. **Separate bucket and credentials.** A dedicated R2 bucket (e.g. `intellix-backups`) with its own API token limited to that bucket. The owner creates it in the Cloudflare dashboard and enables **Bucket Lock / retention** and lifecycle rules there; document the exact clicks in `docs/operations/BACKUP_AND_RESTORE.md`. The app's file bucket token must not be able to touch backups.
2. **Backup job on the server**, not inside the web request process: a `backup` service in `compose.prod.yaml` (profile `tools`) based on the same Postgres major version image (it has `pg_dump`) plus a small Node script built from the backend (`dist/scripts/backup-to-r2.js`) that reuses `CloudflareR2Driver`. Steps: `pg_dump -Fc` → stream through gzip → AES-256-GCM with `BACKUP_ENCRYPTION_KEY` → multipart/streaming upload to `db/daily/YYYY/MM/intellix-<UTC timestamp>.dump.gz.enc` → write a `.json` manifest (size, SHA-256, Postgres version, migration head, row counts of key tables). Never write the plaintext dump to disk.
3. **Also back up uploaded files** while any still live on local disk (until Part A migration is done), and the server config needed to rebuild (`compose.prod.yaml`, nginx site config — no secrets).
4. **Schedule**: systemd timer on the VPS (document it) daily at 02:30 IST; weekly copy on Sunday, monthly copy on the 1st (`db/weekly/`, `db/monthly/`). Rotation: keep 7 daily, 4 weekly, 12 monthly (configurable env), enforced by R2 lifecycle rules plus the script's own prune (prune only after the new backup's checksum is verified).
5. **Failure alerting**: on failure or if no successful backup in 26 h, email the platform super admins (existing platform sender) and write a `PlatformAuditLog`/ops event. Super Admin → Operations shows last backup time, size, status and next run.
6. **Restore**: `npm run backup:restore -- --object <key> --target-db <url>` decrypts and restores into a **scratch** database only (refuses the production `DATABASE_URL`). Monthly automated restore test into a throwaway container that runs `prisma migrate status` and row-count checks, result emailed to super admins.
7. **Keep `deploy-backend.sh`'s pre-deploy dump**, and additionally upload it to R2 under `db/pre-deploy/`.
8. **Second copy (3-2-1)**: document an optional pull to the owner's Mac or a second provider. Mark any new tool as `PROPOSED`.
9. **Runbook** `docs/operations/BACKUP_AND_RESTORE.md`: setup, key handling (store `BACKUP_ENCRYPTION_KEY` in a password manager too — without it backups are useless), restore steps, RPO 24 h / RTO target, and an optional later upgrade to WAL archiving for point-in-time recovery (`PROPOSED`).

## Part C — 12-month retention, export to workspace admins, then delete

### Retention policy (defaults; platform-level setting, per-workspace override allowed only to keep data *longer*)

| Data | Stays in live DB | Exported to admin before delete | Archive kept in R2 | Notes |
|---|---|---|---|---|
| `attendance_records` + punches, selfies (`ATTENDANCE_SELFIE`), raw evidence, GPS/verification JSON | 12 months | Yes | 36 months | Before deleting daily rows, write a **monthly attendance summary** per employee (present/absent/late/leave days, work minutes, overtime, payable units) into a small summary table that is kept 36 months — payroll and labour-law registers need it. Never delete rows of a month whose payroll run is not locked/finalised. |
| Leave requests / ledgers / balances | 12 months after the leave year closes | Yes | 36 months | Current-year balances never touched. |
| Tasks that are completed, archived or soft-deleted (`deletedAt`) | 12 months after `completedAt` / `archivedAt` / `deletedAt` | Yes | 12 months | **Open tasks are never deleted.** Delete the task with its comments, activities, checklists, attachments and proofs (R2 objects too), respecting FK cascades. Parent tasks with a non-eligible subtask are skipped. |
| Notifications, notification deliveries/attempts, outbox events (processed) | 90 days | No (operational data) | — | Pure cleanup; biggest win after attendance. |
| Activity / audit logs | 12 months | Yes | 36 months | Security/audit logs required by DEC rules may need longer — check `.ai/DECISIONS.md` and keep the longer value. |
| HRMS payslips, payroll, employee documents, offboarding records | **Not in this job** | — | — | Governed by `employeeRetentionMonths` (DEC-231); leave as is. |
| Location intelligence data | Already handled by `LocationRetentionService` | — | — | Do not duplicate. |

Show this table in Super Admin and in Workspace Settings → Data & Retention, so admins know what happens to their data.

### Flow (per workspace, monthly job, 1st of the month 03:00 IST, one workspace at a time)

1. **Plan (report-only)**: compute what is due per category with counts and the date range. Store as a `DataRetentionRun` (status `PLANNED`). Mode comes from `DATA_RETENTION_MODE=report|apply` (default `report`, DEC-331 style) plus a per-workspace **legal hold** flag that skips the workspace entirely.
2. **Notice — 14 days before deletion**: email all active workspace `OWNER` and `ADMIN` members (resolve recipients server-side from memberships + RBAC, never from client input): what will be deleted, how many records, the date, and a link to Workspace Settings → Data & Retention where they can download now or ask for a legal hold (owner only, audited).
3. **Export**: build the export package and store it in R2 under `exports/ws/<workspaceId>/<runId>/`: one CSV (or XLSX via `exceljs`) per table/category, a `manifest.json` (row counts, date range, SHA-256 of every file, schema version) and, for files (selfies, attachments, proofs), either include them in the package or a manifest with per-file signed links. If you need a zip library, it is `PROPOSED` — until approved, deliver the export as a folder of files listed on a download page.
4. **Verify**: re-read the stored export, check row counts and checksums against the DB query. On mismatch → stop, mark `EXPORT_FAILED`, alert super admins, delete nothing.
5. **Email the admins**: "Your data export for <range> is ready" with a link to an authenticated download page in the app (not a raw public R2 URL). The page issues short-lived signed URLs (e.g. 15 min) and requires the viewer to still be OWNER/ADMIN of that workspace. Do not attach the data to the email itself (size limits and security). Log every download.
6. **Delete**: only when mode is `apply`, the export is verified, the notice period has passed and there is no legal hold. Batched deletes by id (e.g. 1,000 per batch, short transactions), R2 objects of deleted rows removed after the DB batch commits, `VACUUM (ANALYZE)` hint in the runbook (not `VACUUM FULL` during business hours). Record counts per category in the run and in the workspace audit log.
7. **Archive expiry**: export packages older than the "Archive kept in R2" column are removed by an R2 lifecycle rule plus the job (and the admins were told the expiry date in the email).
8. **Admin UI** (web, Workspace Settings → Data & Retention; read-only summary on mobile): policy table, next run date, last runs with status and counts, list of exports with download, legal-hold toggle (owner), "Export now" button (rate-limited, e.g. once per 24 h, async, emailed when ready).
9. **Super Admin UI**: platform defaults, mode switch (report/apply) with confirmation, per-workspace run history, failures.

### API and contracts

Add endpoints under `/workspaces/:workspaceId/data-retention/*` (policy read, runs list, exports list, export download link, export-now, legal hold) and `/platform/data-retention/*` for super admin. New permissions in `rbac/constants/permissions.constant.ts` (e.g. `data_retention.read`, `data_retention.manage`, `data_export.download`) granted to OWNER/ADMIN system roles only. Update `contracts/api/` OpenAPI and regenerate clients.

### Database

Prisma models (migration, no data loss): `DataRetentionRun`, `DataRetentionRunItem` (category, counts, range, status), `DataExportPackage` (workspaceId, runId, r2 prefix, manifest checksum, expiresAt, createdBy), `AttendanceMonthlySummary`, `WorkspaceDataRetentionSettings` (legal hold, longer overrides). Indexes on `workspaceId` + dates. Add any index the delete queries need (e.g. `attendance_records(workspace_id, date)` if missing) — check `EXPLAIN` on a copy of production size.

## Testing and verification

- Unit tests for policy calculation (boundary dates, IST vs UTC — local DB session time zone is Asia/Kolkata, pass ISO strings in raw SQL), legal hold, payroll-lock skip, open-task protection, recipient resolution (non-admins never get the email, other tenants never included).
- E2E against an **isolated test database** (own `TEST_DATABASE_URL`, never the shared one): seed 13 months of attendance and tasks for two workspaces, run report → export → verify → apply, assert counts, assert the other workspace is untouched, assert export checksum mismatch blocks deletion.
- Backup script: run against a local Docker Postgres, restore into a scratch DB, compare row counts.
- Backend full runs need a big heap: `NODE_OPTIONS=--max-old-space-size=6144`, `jest -w 2`.
- Lint/format only the files you changed.

## Deliverables

1. Code for Parts A, B and C behind the settings above (A can ship first).
2. `docs/operations/BACKUP_AND_RESTORE.md` and `docs/operations/DATA_RETENTION.md` (policy table, flows, owner steps in Cloudflare dashboard, restore drill).
3. OpenAPI updates and regenerated clients.
4. `.ai/` memory sync per `AGENTS.md` §2 Step 3 and a `CHANGELOG.md` entry; new decisions in `.ai/DECISIONS.md`, new packages/tools as `PROPOSED`.
5. An owner checklist at the end of your report: create the two R2 buckets and tokens, enable bucket lock + lifecycle rules, set `BACKUP_ENCRYPTION_KEY` and save it in a password manager, run `storage:migrate-local-to-r2 --dry-run` then `--apply`, turn off local uploads, keep `DATA_RETENTION_MODE=report` for one full month and review the reports before switching to `apply`.

## Open decisions to confirm with the owner before switching retention to `apply`

- Attendance: 12 months live + 36 months archive/summary is the default here because Indian wage/attendance registers are commonly required for 3 years (some Labour Code rules say longer). The owner should confirm with their CA/lawyer; the period is a setting.
- Whether completed tasks should be deleted at all after 12 months or only archived to R2 (default above: deleted after export).
- Monthly "full data" email to admins in addition to the pre-deletion export (default: only pre-deletion export + "Export now" button).
