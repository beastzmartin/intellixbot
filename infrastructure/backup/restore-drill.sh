#!/usr/bin/env bash
# Monthly restore drill: restores the newest offsite database backup into a THROWAWAY Postgres container
# (no network, removed afterwards), checks the migration head and row counts against the backup's manifest,
# and records PASSED/FAILED in the platform (Super Admin → health, and an e-mail alert on failure).
# It never touches the production container.
set -euo pipefail

PG="${PG_CONTAINER:-intellix-postgres}"
BE="${BACKEND_CONTAINER:-intellix-backend}"
DRILL="intellix-restore-drill"
RESTORE="node dist/scripts/backup-restore.js"

[ "$DRILL" != "$PG" ] || { echo "Refusing: drill container name equals the production container." >&2; exit 1; }
log() { echo "[$(date -u +%FT%TZ)] $*"; }

record() { docker exec "$BE" $RESTORE --record-drill "$1" --object "${KEY:-}" --detail "$2" || true; }
fail() { log "FAILED: $1"; record FAILED "$1"; exit 1; }

KEY="$(docker exec "$BE" $RESTORE --latest --print-key)" || fail "no backup recorded"
log "Drill for $KEY"
IMAGE="$(docker inspect -f '{{.Config.Image}}' "$PG")"

docker rm -f "$DRILL" >/dev/null 2>&1 || true
trap 'docker rm -f "$DRILL" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$DRILL" --network none -e POSTGRES_USER=drill -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=drill "$IMAGE" >/dev/null
for i in $(seq 1 60); do docker exec "$DRILL" pg_isready -U drill -d drill >/dev/null 2>&1 && break; sleep 2; done
docker exec "$DRILL" pg_isready -U drill -d drill >/dev/null 2>&1 || fail "drill database did not start"

docker exec "$BE" $RESTORE --object "$KEY" \
  | docker exec -i "$DRILL" pg_restore -U drill -d drill --no-owner --no-privileges --exit-on-error \
  || fail "decrypt or pg_restore failed"

MANIFEST="$(docker exec "$BE" $RESTORE --object "$KEY" --manifest)" || fail "manifest not readable"
q() { docker exec "$DRILL" psql -U drill -d drill -Atc "$1"; }
HEAD="$(q "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at DESC LIMIT 1")"
FAILED_MIGS="$(q "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")"

RESULT="$(MANIFEST="$MANIFEST" HEAD="$HEAD" FAILED_MIGS="$FAILED_MIGS" DRILL="$DRILL" python3 - <<'PY'
import json, os, subprocess
m = json.loads(os.environ["MANIFEST"])
problems = []
if int(os.environ.get("FAILED_MIGS") or "0") != 0:
    problems.append(f"failed migrations present in _prisma_migrations: {os.environ['FAILED_MIGS']}")
if m.get("migrationHead") and m["migrationHead"] != os.environ["HEAD"]:
    problems.append(f"migration head {os.environ['HEAD']} != manifest {m['migrationHead']}")
for table, expected in (m.get("rowCounts") or {}).items():
    out = subprocess.run(["docker", "exec", os.environ["DRILL"], "psql", "-U", "drill", "-d", "drill", "-Atc",
                          f'SELECT count(*) FROM "{table}"'], capture_output=True, text=True)
    got = int(out.stdout.strip() or "-1")
    # Counts in the manifest are taken just after the dump, so a few new rows are normal.
    if got < 0 or (expected > 0 and got == 0) or got > expected or expected - got > max(50, expected // 100):
        problems.append(f"{table}: restored {got}, manifest {expected}")
print("; ".join(problems) if problems else "OK")
PY
)"
[ "$RESULT" = "OK" ] || fail "$RESULT"
log "PASSED"
record PASSED "restored and verified ($(echo "$MANIFEST" | python3 -c 'import json,sys; print(sum(json.load(sys.stdin).get("rowCounts",{}).values()))') rows in checked tables)"
