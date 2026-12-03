#!/usr/bin/env bash
# check-api-drift.sh — fails when the committed generated types differ from
# what the current OpenAPI contract produces.
#
# Run from mobile-frontend/: npm run check:api-drift

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
SPEC_FILE="$ROOT_DIR/../contracts/api/openapi.json"
OUTPUT_FILE="$ROOT_DIR/src/api/generated/openapi.ts"
TMP_DIR="$(mktemp -d)"
TMP_FILE="$TMP_DIR/openapi.ts"
trap 'rm -rf "$TMP_DIR"' EXIT

if [[ ! -f "$SPEC_FILE" ]]; then
  echo "ERROR: OpenAPI spec not found at $SPEC_FILE" >&2
  exit 1
fi

ATMP_QUIET=1 node "$SCRIPT_DIR/normalize-spec.js" "$SPEC_FILE" "$TMP_DIR/openapi.json"
npx --no-install openapi-typescript "$TMP_DIR/openapi.json" --default-non-nullable false --output "$TMP_FILE" > /dev/null

if ! diff -q "$OUTPUT_FILE" "$TMP_FILE" > /dev/null 2>&1; then
  echo "DRIFT: src/api/generated/openapi.ts is out of sync with contracts/api/openapi.json." >&2
  echo "Run 'npm run generate:api' and commit the result." >&2
  diff "$OUTPUT_FILE" "$TMP_FILE" | head -40 >&2 || true
  exit 1
fi

echo "OK: generated types match the OpenAPI contract."
