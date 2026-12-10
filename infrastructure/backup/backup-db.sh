#!/usr/bin/env bash
# Offsite backup of the production database (and, while any remain, uploaded files and server config)
# to the separate backup bucket on Cloudflare R2. Run daily by intellix-backup.timer; safe to run by hand.
#
# Nothing unencrypted is written to disk: pg_dump streams into the backend container, which encrypts
# (AES-256-GCM, BACKUP_ENCRYPTION_KEY) and uploads. The completion marker is sent only when pg_dump/tar
# succeed, so a dump that stops half way is never recorded as a good backup.
#
# Env: DEPLOY_DIR (default /opt/intellixbot), PG_CONTAINER, BACKEND_CONTAINER, PG_USER, PG_DB,
#      UPLOADS_VOLUME (default intellixbot_uploads), NGINX_DIR (default /www/server/panel/vhost/nginx)
set -euo pipefail

DIR="${DEPLOY_DIR:-/opt/intellixbot}"
PG="${PG_CONTAINER:-intellix-postgres}"
BE="${BACKEND_CONTAINER:-intellix-backend}"
PG_USER="${PG_USER:-intellix}"
PG_DB="${PG_DB:-intellix}"
UPLOADS_VOLUME="${UPLOADS_VOLUME:-intellixbot_uploads}"
NGINX_DIR="${NGINX_DIR:-/www/server/panel/vhost/nginx}"
MARKER=$'\n#INTELLIX-DUMP-COMPLETE#\n'
UPLOAD="node dist/scripts/backup-to-r2.js"

log() { echo "[$(date -u +%FT%TZ)] $*"; }
status=0

PGV="$(docker exec "$PG" postgres -V | awk '{print $3}')"
log "Database backup (PostgreSQL $PGV)"
if ! { docker exec "$PG" pg_dump -Fc -U "$PG_USER" -d "$PG_DB" && printf '%s' "$MARKER"; } \
     | docker exec -i "$BE" $UPLOAD --kind db --pg-version "$PGV"; then
  log "ERROR: database backup failed"
  status=1
fi

# Uploaded files: only while some still live on the server disk (after the R2 migration this is empty).
UP="$(docker volume inspect -f '{{.Mountpoint}}' "$UPLOADS_VOLUME" 2>/dev/null || true)"
if [ -n "$UP" ] && [ -n "$(find "$UP" -type f ! -path '*/_healthcheck/*' -print -quit 2>/dev/null)" ]; then
  log "Uploads volume backup"
  if ! { tar -C "$UP" --exclude='./_healthcheck' -cf - . && printf '%s' "$MARKER"; } \
       | docker exec -i "$BE" $UPLOAD --kind uploads; then
    log "ERROR: uploads backup failed"
    status=1
  fi
fi

# Server config needed to rebuild the host. Secrets (.env, backend.env, *.bak) are deliberately left out:
# they live in the password manager.
log "Server config backup"
CONFIG_FILES=()
for f in "$DIR/compose.prod.yaml" "$DIR/DEPLOYED_COMMIT" /etc/systemd/system/intellix-backup.service \
         /etc/systemd/system/intellix-backup.timer /etc/systemd/system/intellix-restore-drill.service \
         /etc/systemd/system/intellix-restore-drill.timer "$NGINX_DIR/0.intellix_cloudflare_geo.conf" \
         "$NGINX_DIR/proxy/www.dash.intellix.bot" "$NGINX_DIR/www.dash.intellix.bot.conf" \
         "$NGINX_DIR/extension/www.dash.intellix.bot"; do
  [ -e "$f" ] && CONFIG_FILES+=("$f")
done
if [ "${#CONFIG_FILES[@]}" -gt 0 ]; then
  if ! { tar -cf - "${CONFIG_FILES[@]}" 2>/dev/null && printf '%s' "$MARKER"; } \
       | docker exec -i "$BE" $UPLOAD --kind config; then
    log "WARNING: config backup failed"
  fi
fi

exit "$status"
