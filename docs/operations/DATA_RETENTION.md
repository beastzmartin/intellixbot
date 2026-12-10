# Data Retention and Admin Exports

Decision: `DEC-344`. Code: `backend/src/modules/data-retention/`, migration `20270117000000_data_retention` (additive; rollback in `backend/prisma/rollbacks/`). Web: Settings → Data & retention (`/settings/data-retention`), Super Admin → System Health → "Data retention".

## Policy (platform defaults)

| Data | Kept in the app | Then | Export kept |
|---|---|---|---|
| Daily attendance rows (incl. selfies still stored, raw evidence, GPS/verification JSON) | 12 months | Exported, **monthly totals kept** (`attendance_monthly_summaries`), rows deleted | 36 months |
| Tasks in the trash (`deletedAt`) | 12 months | Exported (with comments, attachment details and files), then deleted | 36 months |
| Task activity history | 12 months | Exported, then deleted | 36 months |
| Completed tasks | 12 months | **Archived only** (`isArchived`), never deleted — owner decision 2026-12-10 | — |
| Notifications, finished deliveries, published outbox events | 90 days | Deleted, no export (platform-wide) | — |
| Open tasks, leave, payroll, payslips, HR documents, audit logs, location data | — | Not touched by this job | — |

- Workspaces may keep data **longer** (Settings → Data & retention, `PUT /workspaces/:id/data-retention/periods`, 12–120 months); shorter values are refused.
- Attendance of a month whose payroll run is not settled (`DRAFT`…`APPROVED`) is never removed; settled = `LOCKED`, `FINALIZED`, `REVERSED`, `CANCELLED`.
- A trashed task is not removed when anything below it (any depth) is live or was trashed more recently.
- Attendance selfies also have their own, shorter purge (`selfieRetentionDays`, default 90); this job only copies and removes the ones still stored.
- Months are India months (IST). The run starts on the 1st at 03:00 IST.

## Monthly flow per workspace

1. **Plan** — counts what is due (stored as a `data_retention_runs` row, one per workspace per month).
2. **Report mode (default)** — stops here. Admins see the numbers in Settings → Data & retention; nothing is exported, archived or deleted.
3. **Apply mode** —
   1. completed tasks older than 12 months are archived;
   2. an export package is built: one CSV per dataset (`attendance_records`, `attendance_monthly_totals`, `tasks`, `task_comments`, `task_attachments`, `task_activity`), copies of the files that will be deleted, and `manifest.json`. Each file is stored through `PlatformStorageService` (Cloudflare R2 when it is the default), read back and compared with the SHA-256 written; row counts are compared with the database. **Any mismatch → `EXPORT_FAILED`, platform admins are e-mailed, nothing is deleted.**
   3. workspace owner + `OWNER`/`ADMIN` members (resolved on the server) get one e-mail: what will be removed, the date (14 days later), and a link to the download page. The data itself is never attached to e-mails.
   4. after 14 days, unless a legal hold was set or the platform was switched back to report: rows that were exported **and not changed since the export started** are deleted in batches (attendance batches are transactional together with the monthly totals), stored files of deleted rows are removed, and the run becomes `COMPLETED` with counts. Rows changed after the export are kept for the next month.
4. **Legal hold** (owner only) skips the workspace entirely, including archiving, and marks a waiting run `SKIPPED_LEGAL_HOLD`.

Every legal-hold change, period change, deletion run and export download is written to the workspace audit log.

## Exports

- Download page: Settings → Data & retention → Exports → Show files → Download (owners/admins only, checked on every request; files stream through the API, no public R2 URLs).
- "Export now" (owners/admins): full export of tasks, comments, attachment details, activity and attendance; once per 24 hours; e-mailed to the requester when ready; kept 30 days.
- CSV: UTF-8 with BOM (opens in Excel), RFC 4180 quoting; text cells starting with `= + - @` get a leading `'` so spreadsheets do not run them as formulas.
- Expired packages (36 months / 30 days) are removed by the hourly job.

## Switching to apply

Default is report-only. Run in report mode for at least one full month, check the numbers per workspace (Super Admin → System Health → Data retention), confirm the attendance period with your CA/lawyer (Indian wage/attendance registers are commonly kept 3 years — the monthly totals and the 36-month export cover that), and make sure offsite backups run (`docs/operations/BACKUP_AND_RESTORE.md`). Then switch with Super Admin → "Switch to apply" (needs `settings.manage` and a recent sign-in; recorded in the platform audit log), or `DATA_RETENTION_MODE=apply` in `backend.env` (the Super Admin setting wins when set).

Environment: `DATA_RETENTION_MODE=report|apply` (fallback), `DATA_RETENTION_ENABLED=false` stops the hourly job entirely (tests, maintenance).

## Operations

- The job runs hourly in the backend; a lease row in `system_settings` (`retention.lease`) keeps two instances from working at once.
- Failed export: Super Admin → Data retention → "Retry export".
- After the first large deletion, run `VACUUM (ANALYZE) attendance_records;` outside business hours (not `VACUUM FULL`).
- Restore of deleted rows is only possible from offsite backups; the export CSVs are the admin's copy.
