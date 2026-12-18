import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '../..');

function readWebFile(relPath: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), 'utf8');
}

describe('PHX-025 Payroll Maker-Checker & Two-Step Reversal Web UI Guarantees (Part 6.2)', () => {
  it('exposes explicit two-step reversal decision and retro submission endpoints in hrmsPayrollApi', () => {
    const src = readWebFile('src/lib/api/hrms-payroll.api.ts');
    assert.match(src, /decideRunReversal:\s*\(/);
    assert.match(src, /\/reversal\/decide/);
    assert.match(src, /cancelRunReversal:\s*\(/);
    assert.match(src, /createRetroAdjustment:\s*\(/);
    assert.match(src, /expectedSnapshotHash\?:\s*string/);
  });

  it('passes reviewed payload binding options in hrmsApi.decidePayrollRetroAdjustment', () => {
    const src = readWebFile('src/lib/api/hrms.api.ts');
    assert.match(src, /decidePayrollRetroAdjustment:\s*\(/);
    assert.match(src, /expectedReviewHash\?:\s*string/);
    assert.match(src, /expectedDeltaAmount\?:\s*number/);
  });

  it('disables self-approval with clear explanation for both payroll run reversals and retro adjustments', () => {
    const src = readWebFile('src/app/hrms/payroll/runs/page.tsx');
    assert.match(src, /useAuth\(\)/);
    assert.match(src, /This correction was prepared by you and requires an independent authorized reviewer\./);
    assert.match(src, /detail\.runType === 'REVERSAL' && detail\.status === 'PENDING_APPROVAL'/);
    assert.match(src, /Approve reversal/);
    assert.match(src, /Reject reversal/);
    assert.match(src, /expectedReviewHash:\s*ra\.reviewPayloadHash/);
    assert.match(src, /expectedSnapshotHash:\s*detail\.snapshotHash/);
  });

  it('distinguishes reversal request submission from completed reversal in modals and actions', () => {
    const src = readWebFile('src/app/hrms/payroll/runs/page.tsx');
    assert.match(src, /Request reversal/);
    assert.match(src, /Original finalized payroll remains unchanged until approved\./);
    assert.match(src, /Reversal Request/);
    assert.match(src, /!isReversalReq && \['APPROVED', 'APPLIED'\]\.includes\(ra\.status\)/);
  });
});
