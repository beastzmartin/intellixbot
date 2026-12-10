# Offsite Backups and Restore (Cloudflare R2)

Decision: `DEC-343`. Code: `backend/src/modules/backups/`, `backend/src/scripts/backup-to-r2.ts`, `backend/src/scripts/backup-restore.ts`, `infrastructure/backup/`.

## What runs

| What | When | Where it goes | Kept (R2 lifecycle rule) |
|---|---|---|---|
| Database (`pg_dump -Fc`) | Daily 02:30 IST (`intellix-backup.timer`) | `db/daily/YYYY/MM/` | 8 days |
| Weekly copy of that dump | Sundays (IST) | `db/weekly/YYYY/` | 35 days |
| Monthly copy | 1st of the month (IST) | `db/monthly/YYYY/` | 370 days |
| Pre-deploy dump | Every `deploy-backend.sh` run | `db/pre-deploy/YYYY/MM/` (+ local `/opt/intellixbot/backups`, newest 10) | 30 days |
| Uploaded files on the server disk | Daily, only while any remain (until `storage:migrate-local-to-r2` has moved them) | `files/YYYY/MM/` | 35 days |
| Server config (compose file, systemd units, nginx site files — **no secrets**) | Daily | `config/YYYY/MM/` | 35 days |
| Restore drill | 8th of each month, 04:00 IST (`intellix-restore-drill.timer`) | — | result in Super Admin |

- Everything is encrypted before it leaves the server: AES-256-GCM with `BACKUP_ENCRYPTION_KEY` (format `IXBK` v1, auth tag at the end). A changed or truncated file, or a wrong key, fails to decrypt.
- No unencrypted dump is written to disk. `pg_dump` streams into the backend container, which encrypts to a temp file (encrypted bytes only), uploads, checks the object again with HEAD (same size), writes `<object>.manifest.json` (sizes, SHA-256, Postgres version, newest Prisma migration, row counts of key tables, key id) and removes the temp file.
- A dump that stops half way is never recorded as good: the host scripts send a completion marker only after `pg_dump`/`tar` exit successfully; without it the upload is refused and the run is recorded as `FAILED`.
- Results are stored in `system_settings` (`ops.lastBackupAt`, `ops.backup.status`) and shown in Super Admin → Dashboard → "Storage and backup".
- `BackupMonitorService` checks hourly and e-mails platform admins who can read health (`health.read`, owner included), at most once a day, when the latest run failed, no database backup succeeded in 26 hours, or the restore drill failed. It stays quiet until `BACKUP_R2_BUCKET` is set.
- Recovery point: 24 hours (daily). Recovery time target: about 30 minutes for the current ~0.8 GB database. Point-in-time recovery (WAL archiving) is **not** set up; see "Later".

## One-time setup (owner)

1. **Cloudflare dashboard → R2 → Create bucket** `intellix-backups` (location: automatic). Do not make it public.
2. **R2 → Manage API tokens → Create API token**: permission *Object Read & Write*, **Apply to specific bucket: `intellix-backups` only**. This must be a different token from the file-storage bucket's token, so the app's file token can never touch backups. Note the Access Key ID, Secret Access Key and your Account ID.
3. **Bucket → Settings → Object lifecycle rules**, add one rule per prefix (if you set `BACKUP_R2_PREFIX`, put it in front, e.g. `prod/db/daily/`):
   - `db/daily/` → delete after 8 days
   - `db/weekly/` → delete after 35 days
   - `db/monthly/` → delete after 370 days
   - `db/pre-deploy/` → delete after 30 days
   - `files/` and `config/` → delete after 35 days
4. **Bucket → Settings → Bucket lock rules** (protection against deletion, e.g. by ransomware or a leaked key): add a rule on the whole bucket with retention **7 days**. Objects then cannot be deleted or overwritten for 7 days, not even with the backup token. Keep it shorter than the shortest lifecycle rule above.
5. **Make the encryption key** (on your own computer): `openssl rand -base64 32`. Save it in your password manager **first** — without this key no backup can ever be restored, and it is not stored anywhere else except the server.
6. **On the server**, add to `/opt/intellixbot/backend.env` (chmod 600):
   ```
   BACKUP_R2_ACCOUNT_ID=<account id>
   BACKUP_R2_BUCKET=intellix-backups
   BACKUP_R2_ACCESS_KEY_ID=<backup token key id>
   BACKUP_R2_SECRET_ACCESS_KEY=<backup token secret>
   BACKUP_ENCRYPTION_KEY=<the key from step 5>
   # optional: BACKUP_R2_PREFIX=prod
   ```
   Then recreate the backend so it sees them: `cd /opt/intellixbot && docker compose -f compose.prod.yaml up -d backend` (a restart is not enough).
7. **Deploy** this code (`infrastructure/deploy/deploy-backend.sh`). The deploy also copies `infrastructure/backup/` to `/opt/intellixbot/infrastructure/backup/`.
8. **Install the timers** on the server:
   ```
   cp /opt/intellixbot/infrastructure/backup/systemd/intellix-*.{service,timer} /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now intellix-backup.timer intellix-restore-drill.timer
   systemctl list-timers 'intellix-*'
   ```
9. **First run by hand** and check: `systemctl start intellix-backup.service && journalctl -u intellix-backup -n 50`, then `systemctl start intellix-restore-drill.service && journalctl -u intellix-restore-drill -n 50`. Super Admin → Dashboard should show the run, the drill result and state OK.

## Restore

**Always restore into a new, empty database first and check it.** Never restore over the live database while the app is running.

1. Find the backup: newest is `docker exec intellix-backend node dist/scripts/backup-restore.js --latest --print-key`; older ones are listed in the R2 bucket (Cloudflare dashboard) — use the `.dump.enc` object key, not the manifest.
2. Decrypt to a file and only continue if the command exits 0 (the auth check happens at the end of the file):
   ```
   docker exec intellix-backend node dist/scripts/backup-restore.js --object <key> > /root/restore.dump && echo DECRYPT-OK
   ```
3. Restore into a scratch database and compare with the manifest (`--manifest` prints it):
   ```
   docker exec intellix-postgres createdb -U intellix intellix_restore
   docker exec -i intellix-postgres pg_restore -U intellix -d intellix_restore --no-owner --exit-on-error < /root/restore.dump
   ```
4. To switch production to the restored data (outage): stop the backend (`docker compose -f compose.prod.yaml stop backend`), rename the databases (`ALTER DATABASE intellix RENAME TO intellix_broken; ALTER DATABASE intellix_restore RENAME TO intellix;` from the `postgres` database), start the backend, check `/api/v1/health/live` and log in. Keep `intellix_broken` until you are sure.
5. Delete `/root/restore.dump` afterwards (`shred -u`).

The tool never connects to a database itself; it only decrypts to stdout, so it can not overwrite production by mistake. The monthly drill (`restore-drill.sh`) does the same into a throwaway container with no network.

## Lost server

New VPS → install Docker → restore `config/…tar.enc` with `backup-restore.js --object <key> > config.tar` (run the backend image with the `BACKUP_*` variables) → put the secrets back from the password manager → `deploy-backend.sh` → restore the database as above → set up the timers again.

## Limits and notes

- Uploads use a single PUT with a 60 s timeout (fine for today's ~0.8 GB uncompressed / ~150 MB dump). If the dump grows past ~2 GB, switch the upload to multipart first.
- The script does not delete old backups itself; retention is the R2 lifecycle rules above (plus bucket lock against early deletion). Check them once after setup.
- Second copy (3-2-1): optional. Pull `db/monthly/` to another place (your Mac or another provider) monthly. Any new tool for that (`rclone`) is `PROPOSED` and needs approval.
- Later (`PROPOSED`): WAL archiving for point-in-time recovery.
