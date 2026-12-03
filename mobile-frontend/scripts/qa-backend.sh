#!/usr/bin/env bash
# qa-backend.sh — runs the built backend for mobile integration tests on an
# isolated port against the disposable e2e database (task_management_test).
# Never points at task_management_dev. Reads backend/.env; prints no secrets.
#
# Usage (from the repo root): bash mobile-frontend/scripts/qa-backend.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT/backend"
set -a
# shellcheck disable=SC1091
source ./.env
set +a
export DATABASE_URL="${DATABASE_URL/task_management_dev/task_management_test}"
case "$DATABASE_URL" in
  *task_management_test*) ;;
  *) echo "Refusing to start: DATABASE_URL is not the test database." >&2; exit 1 ;;
esac
export APP_PORT="${MOBILE_QA_PORT:-4310}"
export PORT="$APP_PORT"
exec node dist/main
