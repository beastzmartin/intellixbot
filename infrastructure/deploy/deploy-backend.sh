#!/usr/bin/env bash
# Deploy the backend to the production VPS.
#
# Rule: only a commit that is already pushed to GitHub can be deployed.
# The script uploads that exact commit's backend/ folder, builds the image,
# runs Prisma migrations and restarts the API. Server secrets stay in
# /opt/intellixbot/.env and backend.env on the server and are never touched.
#
# Usage:  infrastructure/deploy/deploy-backend.sh
# Env:    DEPLOY_HOST (default root@162.35.39.181), DEPLOY_DIR (default /opt/intellixbot)
set -euo pipefail

HOST="${DEPLOY_HOST:-root@162.35.39.181}"
DIR="${DEPLOY_DIR:-/opt/intellixbot}"

cd "$(git rev-parse --show-toplevel)"
BRANCH="$(git branch --show-current)"
COMMIT="$(git rev-parse HEAD)"

echo "==> Checking that $BRANCH@${COMMIT:0:7} is pushed to GitHub"
git fetch --quiet origin "$BRANCH" || { echo "ERROR: branch '$BRANCH' is not on GitHub. Run: git push -u origin $BRANCH" >&2; exit 1; }
if ! git merge-base --is-ancestor "$COMMIT" "origin/$BRANCH"; then
  echo "ERROR: commit ${COMMIT:0:7} is not pushed. Run: git push origin $BRANCH  — then deploy again." >&2
  exit 1
fi
if ! git diff --quiet HEAD -- backend; then
  echo "NOTE: uncommitted changes in backend/ are NOT deployed (only the pushed commit is)."
fi

echo "==> Uploading backend/ from ${COMMIT:0:7}"
git archive --format=tar "$COMMIT" backend | ssh "$HOST" "set -e; cd '$DIR'; rm -rf backend.new; mkdir backend.new; tar -x -C backend.new --strip-components=1"
# Offsite backup scripts and systemd units (installed once by hand, see docs/operations/BACKUP_AND_RESTORE.md).
git archive --format=tar "$COMMIT" infrastructure/backup | ssh "$HOST" "set -e; mkdir -p '$DIR'; tar -x -C '$DIR'; chmod 700 '$DIR/infrastructure/backup'/*.sh"

echo "==> Building, migrating and restarting on the server"
ssh "$HOST" "set -e; cd '$DIR'
  rm -rf backend.prev; [ -d backend ] && mv backend backend.prev; mv backend.new backend
  C='docker compose -f compose.prod.yaml'
  # Build one image at a time: building both in parallel runs the server out of memory.
  # On failure, put the previous source back; the running container is untouched.
  if ! { \$C build backend && \$C --profile tools build migrate; }; then
    rm -rf backend; mv backend.prev backend
    echo 'ERROR: build failed; nothing was changed on the live API'; exit 1
  fi
  \$C up -d postgres redis
  # Existing data must survive every deploy: back up the database before migrating,
  # and stop if the backup fails. Keeps the newest 10 in $DIR/backups.
  mkdir -p backups; chmod 700 backups
  B=backups/pre-deploy-\$(date -u +%Y%m%dT%H%M%SZ).sql
  if ! docker exec intellix-postgres pg_dump -U intellix -d intellix > \"\$B\" || [ \$(stat -c %s \"\$B\") -lt 1000 ] || ! gzip \"\$B\"; then
    rm -f \"\$B\" \"\$B.gz\"; rm -rf backend; mv backend.prev backend
    echo 'ERROR: database backup failed; deploy stopped, nothing was changed'; exit 1
  fi
  ls -1t backups/pre-deploy-*.sql.gz | tail -n +11 | xargs -r rm -f
  echo \"    Database backed up to $DIR/\$B.gz\"
  # Also keep it offsite when backups are configured (running backend has the script and BACKUP_R2_BUCKET).
  # A failure here does not stop the deploy: the local copy above already exists.
  if [ -n \"\$(docker exec intellix-backend printenv BACKUP_R2_BUCKET 2>/dev/null)\" ] && docker exec intellix-backend test -f dist/scripts/backup-to-r2.js 2>/dev/null; then
    if { gunzip -c \"\$B.gz\" && printf '\\n#INTELLIX-DUMP-COMPLETE#\\n'; } | docker exec -i intellix-backend node dist/scripts/backup-to-r2.js --kind pre-deploy; then
      echo '    Pre-deploy backup copied to R2'
    else
      echo '    WARNING: offsite copy of the pre-deploy backup failed; the local copy is kept'
    fi
  fi
  \$C --profile tools run --rm migrate
  \$C up -d backend
  for i in \$(seq 1 30); do
    s=\$(docker inspect -f '{{.State.Health.Status}}' intellix-backend 2>/dev/null || echo starting)
    [ \"\$s\" = healthy ] && break; sleep 3
  done
  [ \"\$s\" = healthy ] || { echo 'ERROR: backend did not become healthy'; docker logs --tail 40 intellix-backend; exit 1; }
  echo '$BRANCH $COMMIT' > DEPLOYED_COMMIT
  docker image prune -f >/dev/null"

URL="$(ssh "$HOST" 'journalctl -u intellix-tunnel --no-pager | grep -oE "https://[a-z0-9-]+\.trycloudflare\.com" | tail -1')"
echo "==> Deployed $BRANCH@${COMMIT:0:7}"
echo "    Health: $(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$URL/api/v1/health/live")  $URL/api/v1"
