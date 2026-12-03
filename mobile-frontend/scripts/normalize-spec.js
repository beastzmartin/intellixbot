#!/usr/bin/env node
/**
 * Writes a generation-ready copy of ../contracts/api/openapi.json.
 *
 * CONTRACT DEFECT (README / .ai/KNOWN_ISSUES.md MOB3-002): some operationIds are
 * shared by two path aliases (e.g. /auth/send-otp and /auth/otp/send both use
 * AuthController_sendOtp). OpenAPI requires unique operationIds, and
 * openapi-typescript then emits duplicate identifiers. The second and later
 * uses get a `__alias<n>` suffix in the copy only; the contract is untouched.
 *
 * Usage: node scripts/normalize-spec.js <in> <out>
 */
'use strict';
const fs = require('fs');
const [, , input, output] = process.argv;
const spec = JSON.parse(fs.readFileSync(input, 'utf8'));
const seen = new Map();
const renamed = [];
for (const [route, ops] of Object.entries(spec.paths || {})) {
  for (const [method, op] of Object.entries(ops)) {
    if (!op || typeof op !== 'object' || typeof op.operationId !== 'string') continue;
    const n = (seen.get(op.operationId) || 0) + 1;
    seen.set(op.operationId, n);
    if (n > 1) {
      renamed.push(`${method.toUpperCase()} ${route}: ${op.operationId} -> ${op.operationId}__alias${n}`);
      op.operationId = `${op.operationId}__alias${n}`;
    }
  }
}
fs.writeFileSync(output, JSON.stringify(spec));
if (renamed.length > 0 && process.env.ATMP_QUIET !== '1') {
  console.error(`normalize-spec: ${renamed.length} duplicate operationId(s) suffixed:`);
  for (const r of renamed) console.error(`  ${r}`);
}
