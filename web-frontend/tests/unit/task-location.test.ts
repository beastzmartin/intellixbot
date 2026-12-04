import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  directionsUrl,
  emptyPolicy,
  isEnforcedMode,
  policyFromTask,
  policyPayload,
  policyProblem,
  readingBody,
} from '../../src/lib/tasks/task-location-rules.ts';
import { buildUnifiedTaskPayload } from '../../src/lib/tasks/task-creation-adapters.ts';

describe('task location rules (web)', () => {
  it('reads a version 1 config as a completion rule with its old thresholds', () => {
    const p = policyFromTask({
      requiresLocationVerification: true,
      locationVerificationConfig: JSON.stringify({ latitude: 19.07, longitude: 72.87, radiusMeters: 150, maxAccuracyMeters: 250, locationLabel: 'Mumbai Depot' }),
    });
    assert.equal(p.mode, 'COMPLETION');
    assert.deepEqual([p.site?.name, p.site?.radiusMeters, p.maxAccuracyMeters, p.maxReadingAgeSeconds], ['Mumbai Depot', 150, 250, 300]);
    assert.equal(policyFromTask({}).mode, 'NONE');
    assert.equal(policyFromTask({ locationVerificationConfig: { latitude: 1, longitude: 2 } }).mode, 'INFORMATIONAL');
  });

  it('reads a version 2 config as stored', () => {
    const stored = { ...emptyPolicy(), mode: 'START_AND_COMPLETION' as const, site: { latitude: 1, longitude: 2, radiusMeters: 80 }, checkpoints: [{ id: 'a', latitude: 1, longitude: 2, radiusMeters: 40 }] };
    const p = policyFromTask({ locationVerificationConfig: stored });
    assert.equal(p.mode, 'START_AND_COMPLETION');
    assert.equal(p.checkpoints.length, 1);
  });

  it('blocks saving rules that cannot be enforced', () => {
    assert.equal(policyProblem(emptyPolicy()), null);
    assert.match(policyProblem({ ...emptyPolicy(), mode: 'COMPLETION' })!, /Choose the task location/);
    assert.match(policyProblem({ ...emptyPolicy(), mode: 'START', site: { latitude: 120, longitude: 0, radiusMeters: 100 } })!, /Choose/);
    const withBadCp = { ...emptyPolicy(), mode: 'COMPLETION' as const, site: { latitude: 1, longitude: 1, radiusMeters: 100 }, checkpoints: [{ latitude: null, longitude: 1, radiusMeters: 50 }] };
    assert.match(policyProblem(withBadCp)!, /Checkpoint 1/);
    const infoWithCp = { ...withBadCp, mode: 'INFORMATIONAL' as const, checkpoints: [{ latitude: 1, longitude: 1, radiusMeters: 50 }] };
    assert.match(policyProblem(infoWithCp)!, /requires location/);
  });

  it('builds the payload: null for no location, ids for checkpoints, none for informational', () => {
    assert.equal(policyPayload(emptyPolicy()), null);
    const p = policyPayload({ ...emptyPolicy(), mode: 'COMPLETION', site: { latitude: 1, longitude: 1, radiusMeters: 100 }, checkpoints: [{ latitude: 1, longitude: 1, radiusMeters: 50 }], instructions: '  ' })!;
    assert.equal(p.checkpoints[0].id, 'cp_1');
    assert.equal(p.checkpoints[0].required, true);
    assert.equal(p.instructions, null);
    const info = policyPayload({ ...emptyPolicy(), mode: 'INFORMATIONAL', site: { latitude: 1, longitude: 1, radiusMeters: 100 }, checkpoints: [{ latitude: 1, longitude: 1, radiusMeters: 50 }] })!;
    assert.equal(info.checkpoints.length, 0);
    assert.equal(isEnforcedMode('INFORMATIONAL'), false);
  });

  it('labels browser readings as browser readings and never invents coordinates', () => {
    const ok = readingBody({ kind: 'reading', latitude: 1, longitude: 2, accuracyMeters: 30, capturedAt: '2026-12-04T00:00:00.000Z' });
    assert.equal(ok.deviceSource, 'BROWSER');
    assert.match(ok.clientEventId, /^web_[A-Za-z0-9_-]+$/);
    const denied = readingBody({ kind: 'denied' }) as Record<string, unknown>;
    assert.equal(denied.permissionDenied, true);
    assert.equal(denied.latitude, undefined);
    const failed = readingBody({ kind: 'failed', reason: 'timeout' }) as Record<string, unknown>;
    assert.equal(failed.latitude, undefined);
    assert.equal(failed.failureReason, 'timeout');
  });

  it('builds a directions link without an API key', () => {
    assert.equal(directionsUrl(25.2, 55.27), 'https://www.google.com/maps/dir/?api=1&destination=25.2%2C55.27');
  });

  it('sends an informational location even though it is not enforced', () => {
    const cfg = policyPayload({ ...emptyPolicy(), mode: 'INFORMATIONAL', site: { latitude: 1, longitude: 1, radiusMeters: 100 } });
    const payload = buildUnifiedTaskPayload({ title: 'Visit', requiresLocationVerification: false, locationVerificationConfig: cfg } as any) as any;
    assert.equal(payload.requiresLocationVerification, false);
    assert.equal(payload.locationVerificationConfig.mode, 'INFORMATIONAL');
  });
});
