#!/usr/bin/env bash
# Deploy the backend to the production VPS with preflight validation, backup,
# migration compatibility checks, bounded readiness verification, structured logging,
# failure alerting, and automatic previous-release rollback on compatible failures.
#
# Rule: only a commit that is already pushed to GitHub can be deployed.
# Server secrets stay in /opt/intellixbot/.env and backend.env on the server and are never touched.
# Existing database records and uploads are preserved across every deploy and rollback.
#
# Usage:  infrastructure/deploy/deploy-backend.sh
# Env:    DEPLOY_HOST (default root@162.35.39.181), DEPLOY_DIR (default /opt/intellixbot)
set -euo pipefail

HOST="${DEPLOY_HOST:-root@162.35.39.181}"
DIR="${DEPLOY_DIR:-/opt/intellixbot}"
HEALTH_RETRIES="${DEPLOY_HEALTH_RETRIES:-30}"
HEALTH_INTERVAL_SEC="${DEPLOY_HEALTH_INTERVAL_SEC:-3}"
MIN_FREE_DISK_MB="${DEPLOY_MIN_FREE_DISK_MB:-2048}"
BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DEPLOY_RUN_ID="rel-$(date -u +%Y%m%dT%H%M%SZ)-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n' || echo 0000)"

cd "$(git rev-parse --show-toplevel)"
BRANCH="$(git branch --show-current)"
COMMIT="$(git rev-parse HEAD)"

echo "==> Checking that $BRANCH@${COMMIT:0:7} is pushed to GitHub (release $DEPLOY_RUN_ID)"
git fetch --quiet origin "$BRANCH" || {
  echo "ERROR: branch '$BRANCH' is not on GitHub. Run: git push -u origin $BRANCH" >&2
  exit 1
}
if ! git merge-base --is-ancestor "$COMMIT" "origin/$BRANCH"; then
  echo "ERROR: commit ${COMMIT:0:7} is not pushed. Run: git push origin $BRANCH  — then deploy again." >&2
  exit 1
fi
if ! git diff --quiet HEAD -- backend; then
  echo "NOTE: uncommitted changes in backend/ are NOT deployed (only the pushed commit is)."
fi

echo "==> Uploading backend/ from ${COMMIT:0:7}"
git archive --format=tar "$COMMIT" backend | ssh "$HOST" "set -euo pipefail; cd '$DIR'; rm -rf backend.new; mkdir backend.new; tar -x -C backend.new --strip-components=1"

# Offsite backup scripts and systemd units (installed once by hand, see docs/operations/BACKUP_AND_RESTORE.md).
git archive --format=tar "$COMMIT" infrastructure/backup | ssh "$HOST" "set -euo pipefail; mkdir -p '$DIR'; tar -x -C '$DIR'; chmod 700 '$DIR/infrastructure/backup'/*.sh"

echo "==> Running preflight checks, build, migration, readiness verification & rollback safety on $HOST"
ssh -o ServerAliveInterval=20 -o ServerAliveCountMax=30 "$HOST" bash -s -- "$DIR" "$BRANCH" "$COMMIT" "$HEALTH_RETRIES" "$HEALTH_INTERVAL_SEC" "$BUILD_TIME" "$DEPLOY_RUN_ID" "$MIN_FREE_DISK_MB" <<'REMOTE_EOF'
set -euo pipefail

DIR="$1"
DEPLOY_BRANCH="$2"
DEPLOY_COMMIT="$3"
HEALTH_RETRIES="$4"
HEALTH_INTERVAL_SEC="$5"
DEPLOY_BUILD_TIME="$6"
DEPLOY_RUN_ID="$7"
MIN_FREE_DISK_MB="$8"

cd "$DIR"
C='docker compose -f compose.prod.yaml'
mkdir -p logs backups
chmod 700 logs backups

log_deploy_event() {
  local status="$1"
  local message="$2"
  local ts
  ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  DEPLOY_RUN_ID="$DEPLOY_RUN_ID" DEPLOY_BRANCH="$DEPLOY_BRANCH" DEPLOY_COMMIT="$DEPLOY_COMMIT" \
    EVENT_STATUS="$status" EVENT_MSG="$message" EVENT_TS="$ts" python3 - <<'PY' >> logs/deploy-history.jsonl || true
import json, os
print(json.dumps({
  "releaseId": os.environ["DEPLOY_RUN_ID"],
  "branch": os.environ["DEPLOY_BRANCH"],
  "commit": os.environ["DEPLOY_COMMIT"],
  "status": os.environ["EVENT_STATUS"],
  "message": os.environ["EVENT_MSG"],
  "timestamp": os.environ["EVENT_TS"],
}))
PY
}

notify_deploy_failure() {
  local summary="$1"
  printf '%s [%s] %s@%s: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$DEPLOY_RUN_ID" "$DEPLOY_BRANCH" "${DEPLOY_COMMIT:0:7}" "$summary" > logs/last-failure.txt
  chmod 600 logs/last-failure.txt
  local webhook
  webhook="$(grep -E '^DEPLOY_ALERT_WEBHOOK_URL=' backend.env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
  if [ -n "$webhook" ]; then
    DEPLOY_RUN_ID="$DEPLOY_RUN_ID" DEPLOY_COMMIT="$DEPLOY_COMMIT" ALERT_MSG="$summary" WEBHOOK_URL="$webhook" python3 - <<'PY' || true
import json, os, urllib.request
req = urllib.request.Request(
  os.environ["WEBHOOK_URL"],
  data=json.dumps({
    "event": "deploy_failure",
    "releaseId": os.environ["DEPLOY_RUN_ID"],
    "commit": os.environ["DEPLOY_COMMIT"][:12],
    "summary": os.environ["ALERT_MSG"],
  }).encode(),
  headers={"Content-Type": "application/json"},
  method="POST",
)
urllib.request.urlopen(req, timeout=5).read()
PY
  fi
}

# --- Preflight validation before moving live files or restarting containers ---
for req_file in compose.prod.yaml .env backend.env backend.new/package.json; do
  if [ ! -f "$req_file" ]; then
    log_deploy_event 'PREFLIGHT_FAILED' "Missing required deployment file: $req_file"
    notify_deploy_failure "Preflight failed: missing $req_file"
    echo "ERROR: Required file missing on server: $DIR/$req_file" >&2
    exit 1
  fi
done

AVAIL_MB="$(df -Pm "$DIR" | awk 'NR==2 {print $4}')"
if [ -n "$AVAIL_MB" ] && [ "$AVAIL_MB" -lt "$MIN_FREE_DISK_MB" ]; then
  log_deploy_event 'PREFLIGHT_FAILED' "Insufficient disk space (${AVAIL_MB}MB free < ${MIN_FREE_DISK_MB}MB required)"
  notify_deploy_failure "Preflight failed: insufficient disk space (${AVAIL_MB}MB)"
  echo "ERROR: Insufficient free disk space on $DIR (${AVAIL_MB}MB < ${MIN_FREE_DISK_MB}MB)." >&2
  exit 1
fi

$C config -q || {
  log_deploy_event 'PREFLIGHT_FAILED' 'compose.prod.yaml validation failed'
  notify_deploy_failure 'Preflight failed: invalid compose.prod.yaml'
  echo 'ERROR: compose.prod.yaml configuration is invalid.' >&2
  exit 1
}

APP_VERSION="$(python3 -c 'import json; print(json.load(open("backend.new/package.json")).get("version","0.1.0"))' 2>/dev/null || echo '0.1.0')"

list_applied_migrations() {
  docker exec intellix-postgres psql -U intellix -d intellix -Atqc \
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY started_at, migration_name;" \
    2>/dev/null || true
}

scan_destructive_migrations() {
  local migration_list="$1"
  local sql_file name
  local pattern='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|VIEW|DATABASE)|TRUNCATE[[:space:]]|DELETE[[:space:]]+FROM|ALTER[[:space:]]+TABLE[[:space:]].*ALTER[[:space:]]+COLUMN[[:space:]].*TYPE[[:space:]]'
  while IFS= read -r name; do
    [ -z "$name" ] && continue
    sql_file="backend/prisma/migrations/$name/migration.sql"
    [ -f "$sql_file" ] || continue
    if sed 's/--.*$//' "$sql_file" | tr '\n' ' ' | grep -qiE "$pattern"; then
      printf '%s\n' "$name"
    fi
  done <<< "$migration_list"
}

compute_new_migrations() {
  local before_list="$1"
  local after_list="$2"
  local mig
  while IFS= read -r mig; do
    [ -z "$mig" ] && continue
    if [ -z "$before_list" ] || ! printf '%s\n' "$before_list" | grep -Fxq "$mig"; then
      printf '%s\n' "$mig"
    fi
  done <<< "$after_list"
}

# Verify staged migration directory structure & warn cleanly if any pending migration lacks migration.sql
for mdir in backend.new/prisma/migrations/*/; do
  [ -d "$mdir" ] || continue
  if [ ! -f "${mdir}migration.sql" ]; then
    log_deploy_event 'PREFLIGHT_FAILED' "Malformed migration directory missing migration.sql: $mdir"
    notify_deploy_failure "Preflight failed: missing migration.sql in $mdir"
    echo "ERROR: Malformed migration directory missing migration.sql: $mdir" >&2
    exit 1
  fi
done

wait_for_backend_healthy() {
  local max_retries="$1"
  local interval_sec="$2"
  local status='starting'
  local i
  for i in $(seq 1 "$max_retries"); do
    status="$(docker inspect -f '{{.State.Health.Status}}' intellix-backend 2>/dev/null || echo starting)"
    if [ "$status" = 'healthy' ] || [ "$status" = 'none' ]; then
      if docker exec intellix-backend node -e "fetch('http://127.0.0.1:' + (process.env.APP_PORT || 4000) + '/api/v1/health/ready', { signal: AbortSignal.timeout(4000) }).then(async (r) => { const j = await r.json().catch(() => null); const st = j && j.data && j.data.status; const allowDegraded = process.env.DEPLOY_ALLOW_DEGRADED_REDIS === 'true'; process.exit(r.ok && (st === 'ready' || (allowDegraded && st === 'degraded')) ? 0 : 1); }).catch(() => process.exit(1))" 2>/dev/null; then
        return 0
      fi
      status='not_ready'
    elif [ "$status" = 'unhealthy' ]; then
      break
    fi
    sleep "$interval_sec"
  done
  echo "    Container readiness status: $status" >&2
  return 1
}

rollback_application() {
  local reason="$1"
  local before_migrations="$2"
  local prev_image_ref="$3"
  local prev_image_id="$4"
  local backup_path="$5"
  local after_migrations new_migrations destructive_migrations mig

  echo "ERROR: $reason" >&2
  docker logs --tail 60 intellix-backend >&2 || true

  after_migrations="$(list_applied_migrations)"
  new_migrations="$(compute_new_migrations "$before_migrations" "$after_migrations")"

  if [ -n "$new_migrations" ]; then
    echo '    New database migrations applied during this attempt:' >&2
    while IFS= read -r mig; do
      [ -n "$mig" ] && echo "      - $mig" >&2
    done <<< "$new_migrations"
    echo '    POLICY: Migrations are NEVER automatically reversed or rolled back.' >&2

    destructive_migrations="$(scan_destructive_migrations "$new_migrations")"
    if [ -n "$destructive_migrations" ]; then
      echo 'ERROR: Destructive migration(s) already committed to PostgreSQL:' >&2
      while IFS= read -r mig; do
        [ -n "$mig" ] && echo "      - $mig" >&2
      done <<< "$destructive_migrations"
      echo '    Automatic application rollback halted to avoid incompatible schema mismatch.' >&2
      echo '    RECOVERY: Follow docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md or restore pre-deploy dump after owner sign-off.' >&2
      [ -n "$backup_path" ] && echo "    Pre-deploy backup preserved at: $DIR/$backup_path" >&2
      log_deploy_event 'ROLLBACK_BLOCKED_DESTRUCTIVE_SCHEMA' "$reason; migrations: $(echo "$destructive_migrations" | tr '\n' ',')"
      notify_deploy_failure "$reason (automatic rollback halted due to schema changes; backup=$backup_path)"
      exit 1
    fi
    echo '    Verified newly applied migrations are non-destructive; proceeding with application rollback.' >&2
  else
    echo '    No new database migrations were applied during this deploy attempt.' >&2
  fi

  if [ ! -d backend.prev ]; then
    log_deploy_event 'ROLLBACK_FAILED_NO_PREV' "$reason"
    notify_deploy_failure "$reason (no backend.prev directory for rollback)"
    echo 'ERROR: No previous release directory (backend.prev) available for rollback.' >&2
    exit 1
  fi

  echo '==> Rolling back application to previous release (backend.prev)...' >&2
  rm -rf backend.failed
  [ -d backend ] && mv backend backend.failed
  mv backend.prev backend

  if [ -n "$prev_image_id" ] && [ -n "$prev_image_ref" ] && docker image inspect intellix-backend:rollback >/dev/null 2>&1; then
    docker tag intellix-backend:rollback "$prev_image_ref"
    $C up -d --no-build backend
  else
    $C build backend
    $C up -d backend
  fi

  if wait_for_backend_healthy "$HEALTH_RETRIES" "$HEALTH_INTERVAL_SEC"; then
    log_deploy_event 'ROLLED_BACK_OK' "$reason"
    notify_deploy_failure "$reason — automatically rolled back to previous release; failed release kept in backend.failed/"
    echo '==> Previous release rolled back and verified healthy. Failed release preserved in backend.failed/.' >&2
  else
    log_deploy_event 'ROLLBACK_READINESS_FAILED' "$reason"
    notify_deploy_failure "$reason — automatic rollback failed readiness verification; pre-deploy backup at $backup_path"
    echo 'ERROR: Rolled-back backend container also failed readiness verification.' >&2
    [ -n "$backup_path" ] && echo "    Pre-deploy backup preserved at: $DIR/$backup_path" >&2
  fi
  exit 1
}

log_deploy_event 'STARTED' "Deploying version=$APP_VERSION"

PREV_IMAGE_ID="$(docker inspect -f '{{.Image}}' intellix-backend 2>/dev/null || true)"
PREV_IMAGE_REF="$(docker inspect -f '{{.Config.Image}}' intellix-backend 2>/dev/null || true)"
if [ -n "$PREV_IMAGE_ID" ]; then
  docker tag "$PREV_IMAGE_ID" intellix-backend:rollback >/dev/null 2>&1 || true
fi

rm -rf backend.prev backend.failed
[ -d backend ] && mv backend backend.prev
mv backend.new backend

# Build one image at a time: building both in parallel runs the server out of memory.
# On failure, put the previous source back; the running container is untouched.
if ! {
  $C build \
    --build-arg "APP_VERSION=$APP_VERSION" \
    --build-arg "APP_COMMIT_SHA=$DEPLOY_COMMIT" \
    --build-arg "APP_BUILD_TIME=$DEPLOY_BUILD_TIME" \
    --build-arg "RELEASE_STAGE=Production Release" \
    backend && \
  $C --profile tools build migrate
}; then
  rm -rf backend
  [ -d backend.prev ] && mv backend.prev backend
  docker rmi intellix-backend:rollback >/dev/null 2>&1 || true
  log_deploy_event 'BUILD_FAILED' 'Docker build failed; live API untouched'
  notify_deploy_failure 'Docker build failed; live API untouched'
  echo 'ERROR: build failed; nothing was changed on the live API' >&2
  exit 1
fi

$C up -d postgres redis

# Wait briefly for PostgreSQL readiness before taking the mandatory pre-deploy backup.
pg_ready=0
for i in $(seq 1 20); do
  if docker exec intellix-postgres pg_isready -U intellix -d intellix >/dev/null 2>&1; then
    pg_ready=1
    break
  fi
  sleep 2
done
if [ "$pg_ready" -ne 1 ]; then
  rm -rf backend
  [ -d backend.prev ] && mv backend.prev backend
  log_deploy_event 'POSTGRES_NOT_READY' 'PostgreSQL not ready before backup'
  notify_deploy_failure 'PostgreSQL not ready before backup; live API untouched'
  echo 'ERROR: postgres did not become ready before backup; deploy stopped, live API untouched' >&2
  exit 1
fi

# Existing data must survive every deploy: back up the database before migrating,
# and stop if the backup fails. Keeps the newest 10 in $DIR/backups.
B="backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).sql"
if ! docker exec intellix-postgres pg_dump -U intellix -d intellix > "$B" || [ "$(wc -c < "$B")" -lt 1000 ] || ! gzip "$B"; then
  rm -f "$B" "$B.gz"
  rm -rf backend
  [ -d backend.prev ] && mv backend.prev backend
  log_deploy_event 'BACKUP_FAILED' 'Pre-deploy pg_dump failed'
  notify_deploy_failure 'Pre-deploy database backup failed; deploy halted cleanly'
  echo 'ERROR: database backup failed; deploy stopped, nothing was changed' >&2
  exit 1
fi
for old in $(ls -1t backups/pre-deploy-*.sql.gz 2>/dev/null | tail -n +11); do
  rm -f "$old"
done
echo "    Database backed up to $DIR/$B.gz"

# Also keep it offsite when backups are configured (running backend has the script and BACKUP_R2_BUCKET).
if [ -n "$(docker exec intellix-backend printenv BACKUP_R2_BUCKET 2>/dev/null || true)" ] && docker exec intellix-backend test -f dist/scripts/backup-to-r2.js 2>/dev/null; then
  if { gunzip -c "$B.gz" && printf '\n#INTELLIX-DUMP-COMPLETE#\n'; } | docker exec -i intellix-backend node dist/scripts/backup-to-r2.js --kind pre-deploy; then
    echo '    Pre-deploy backup copied to R2'
  else
    echo '    WARNING: offsite copy of the pre-deploy backup failed; the local copy is kept'
  fi
fi

BEFORE_MIGRATIONS="$(list_applied_migrations)"

# -T and </dev/null: this script reaches the server as ssh stdin; `compose run` would otherwise read (swallow)
# the rest of it, so the new container was never started (seen on 2026-12-18).
if ! $C --profile tools run --rm -T migrate </dev/null; then
  rollback_application 'Prisma migrate deploy failed' "$BEFORE_MIGRATIONS" "$PREV_IMAGE_REF" "$PREV_IMAGE_ID" "$B.gz"
fi

if ! $C up -d backend; then
  rollback_application 'Failed to start new backend container' "$BEFORE_MIGRATIONS" "$PREV_IMAGE_REF" "$PREV_IMAGE_ID" "$B.gz"
fi

if ! wait_for_backend_healthy "$HEALTH_RETRIES" "$HEALTH_INTERVAL_SEC"; then
  rollback_application 'Backend failed readiness checks within timeout window' "$BEFORE_MIGRATIONS" "$PREV_IMAGE_REF" "$PREV_IMAGE_ID" "$B.gz"
fi

echo "$DEPLOY_BRANCH $DEPLOY_COMMIT" > DEPLOYED_COMMIT
log_deploy_event 'SUCCEEDED' "version=$APP_VERSION backup=$B.gz"
docker rmi intellix-backend:rollback >/dev/null 2>&1 || true
docker image prune -f >/dev/null
REMOTE_EOF

# The remote part must have finished: it writes DEPLOYED_COMMIT only after the new container is healthy.
LIVE_MARKER="$(ssh -o ServerAliveInterval=20 "$HOST" "cat '$DIR/DEPLOYED_COMMIT' 2>/dev/null" || true)"
if [ "${LIVE_MARKER##* }" != "$COMMIT" ]; then
  echo "ERROR: the server reports '$LIVE_MARKER', not $COMMIT. The release did not complete; check the backend container." >&2
  exit 1
fi

URL="${API_PUBLIC_ORIGIN:-https://backend.intellix.bot}"
READY_BODY_AND_CODE="$(curl -sS -w '\n%{http_code}' --max-time 20 "$URL/api/v1/health/ready" || printf '\n000')"
READY_CODE="${READY_BODY_AND_CODE##*$'\n'}"
LIVE_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$URL/api/v1/health/live" || echo 000)"

echo "==> Deployed $BRANCH@${COMMIT:0:7} ($DEPLOY_RUN_ID)"
echo "    Liveness:  HTTP $LIVE_CODE  $URL/api/v1/health/live"
echo "    Readiness: HTTP $READY_CODE  $URL/api/v1/health/ready"

if [ "$READY_CODE" != "200" ]; then
  echo "ERROR: Public readiness check returned HTTP $READY_CODE (expected 200). Release is NOT verified healthy." >&2
  exit 1
fi
