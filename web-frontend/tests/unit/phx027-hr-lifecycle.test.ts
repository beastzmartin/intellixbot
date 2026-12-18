import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function readWeb(relPath: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), 'utf8');
}

describe('PHX-005 & PHX-027 Web UI — Documents, Recruitment & Offboarding Guardrails', () => {
  it('exposes public job detail, offer withdrawal, and review-hash contracts in hrmsLifecycleApi', () => {
    const lifecycleApi = readWeb('src/lib/api/hrms-lifecycle.api.ts');
    assert.match(lifecycleApi, /getPublicJobDetail:/);
    assert.match(lifecycleApi, /'WITHDRAW'/);
    assert.match(lifecycleApi, /decideRequisition:[\s\S]*expectedReviewHash\?: string/);
    assert.match(lifecycleApi, /decideOffboarding:[\s\S]*decision: 'APPROVE' \| 'REJECT' \| 'WITHDRAW'/);
  });

  it('prevents creator self-approval and gates Send/Accept/Withdraw transitions in Recruitment UI', () => {
    const page = readWeb('src/app/hrms/recruitment/page.tsx');
    assert.match(page, /useAuth/);
    assert.match(page, /r\.requestedById !== user\?\.id/);
    assert.match(page, /ofr\.createdById !== user\?\.id/);
    assert.match(page, /ofr\.status === 'APPROVED'/);
    assert.match(page, /ofr\.status === 'SENT'/);
    assert.match(page, /action: 'WITHDRAW'/);
  });

  it('prevents initiator/self exit approval and hides premature Revoke Access & F&F buttons in Offboarding UI', () => {
    const page = readWeb('src/app/hrms/offboarding/page.tsx');
    assert.match(page, /useAuth/);
    assert.match(page, /c\.initiatedById !== user\.id && c\.employee\?\.userId !== user\.id/);
    assert.match(page, /decision: 'REJECT'/);
    assert.match(page, /decision: 'WITHDRAW'/);
    assert.match(page, /\['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD'\]\.includes\(c\.status\)/);
  });

  it('attaches per-submission idempotencyKey and surfaces errors cleanly in Documents UI', () => {
    const page = readWeb('src/app/hrms/documents/page.tsx');
    assert.match(page, /fd\.append\(\s*'idempotencyKey'/);
    assert.match(page, /setError\(err\?\.message \|\| 'Upload failed'\)/);
  });
});
