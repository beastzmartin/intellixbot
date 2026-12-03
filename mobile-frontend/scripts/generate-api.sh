#!/usr/bin/env bash
# generate-api.sh — generates request/parameter types from the OpenAPI contract.
#
# Source: ../contracts/api/openapi.json (single source of truth).
# Output: src/api/generated/openapi.ts (never edit by hand; commit the result).
#
# Run from mobile-frontend/: npm run generate:api

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
SPEC_FILE="$ROOT_DIR/../contracts/api/openapi.json"
OUTPUT_FILE="$ROOT_DIR/src/api/generated/openapi.ts"

if [[ ! -f "$SPEC_FILE" ]]; then
  echo "ERROR: OpenAPI spec not found at $SPEC_FILE" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
node "$SCRIPT_DIR/normalize-spec.js" "$SPEC_FILE" "$TMP_DIR/openapi.json"
npx --no-install openapi-typescript "$TMP_DIR/openapi.json" --default-non-nullable false --output "$OUTPUT_FILE"
echo "Generated: src/api/generated/openapi.ts"
