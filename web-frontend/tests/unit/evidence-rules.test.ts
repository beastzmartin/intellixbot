import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  SLOT_PRESETS,
  emptyEvidenceDraft,
  emptyRules,
  missingEvidence,
  readRules,
  toEvidencePayload,
} from '../../src/lib/tasks/evidence-rules.ts';

describe('web evidence rules helpers', () => {
  it('reads API objects and JSON text, and treats empty rules as none', () => {
    assert.equal(readRules(null), null);
    assert.equal(readRules('{bad'), null);
    assert.equal(readRules(emptyRules()), null);
    const r = readRules(JSON.stringify({ signature: { required: true, label: 'Sign' } }));
    assert.equal(r?.signature?.label, 'Sign');
  });

  it('lists what is missing in plain words', () => {
    const rules = {
      ...emptyRules(),
      location: { required: true, geofence: { latitude: 28.6315, longitude: 77.2167, radiusMeters: 100 }, maxAccuracyMeters: 30 },
      photoSlots: SLOT_PRESETS.before_after,
      signature: { required: true, label: 'Customer signature' },
      formFields: [{ key: 'safe', label: 'Area left safe', type: 'boolean' as const, required: true }],
    };
    const draft = emptyEvidenceDraft();
    assert.deepEqual(missingEvidence(rules, draft), [
      'Capture your location',
      'Before photo: 1 more photo(s)',
      'After photo: 1 more photo(s)',
      'Customer signature',
      'Area left safe',
    ]);
    draft.location = { latitude: 28.6415, longitude: 77.2167, accuracyMeters: 80, capturedAt: '2026-12-10T10:00:00Z' };
    const m = missingEvidence(rules, draft);
    assert.match(m[0], /m from the site \(limit 100 m\)/);
    assert.equal(m[1], 'GPS accuracy must be within 30 m');
  });

  it('builds the API evidence object only from what was captured', () => {
    assert.equal(toEvidencePayload(emptyEvidenceDraft()), undefined);
    const d = emptyEvidenceDraft();
    d.formValues = { outcome: 'Fixed' };
    assert.deepEqual(toEvidencePayload(d), { formValues: { outcome: 'Fixed' } });
  });
});
