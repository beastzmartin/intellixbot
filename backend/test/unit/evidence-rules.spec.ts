import {
  evaluateEvidence,
  readEvidenceRules,
  sanitizeEvidence,
  validateEvidenceRules,
} from '../../src/modules/tasks/domain/evidence-rules';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

// Site at Connaught Place, New Delhi; ~40 m and ~1.1 km away.
const SITE = { latitude: 28.6315, longitude: 77.2167 };
const NEAR = { latitude: 28.6318, longitude: 77.2169 };
const FAR = { latitude: 28.6415, longitude: 77.2167 };

function rules(input: Record<string, unknown>) {
  const { rules: r, issues } = validateEvidenceRules(input);
  expect(issues).toEqual([]);
  return r!;
}

describe('evidence rules v2 — validation', () => {
  it('treats null as no rules', () => {
    expect(validateEvidenceRules(null)).toEqual({ rules: null, issues: [] });
    expect(readEvidenceRules(null)).toBeNull();
  });

  it('rejects bad geofence, duplicate keys and one-option selects', () => {
    const { rules: r, issues } = validateEvidenceRules({
      location: { geofence: { latitude: 200, longitude: 0, radiusMeters: 50 } },
      photoSlots: [{ key: 'before' }, { key: 'before' }],
      formFields: [{ key: 'grade', type: 'select', options: ['A'] }],
    });
    expect(r).toBeNull();
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['EVIDENCE_GEOFENCE_INVALID', 'EVIDENCE_SLOT_KEY', 'EVIDENCE_FIELD_OPTIONS']),
    );
  });

  it('normalizes slots: selfie implies live capture, required implies minCount >= 1', () => {
    const r = rules({ photoSlots: [{ key: 'Selfie', selfie: true }] });
    expect(r.photoSlots[0]).toMatchObject({ key: 'selfie', required: true, minCount: 1, liveCaptureOnly: true });
  });

  it('a geofence makes location required', () => {
    const r = rules({ location: { geofence: { ...SITE, radiusMeters: 100 } } });
    expect(r.location?.required).toBe(true);
  });

  it('reads corrupt stored JSON as no rules', () => {
    expect(readEvidenceRules('{not json')).toBeNull();
  });
});

describe('evidence rules v2 — evaluation', () => {
  it('passes a complete field-service submission', () => {
    const r = rules({
      location: { geofence: { ...SITE, radiusMeters: 100 }, maxAccuracyMeters: 50 },
      photoSlots: [
        { key: 'before', label: 'Before', liveCaptureOnly: true },
        { key: 'after', label: 'After', liveCaptureOnly: true },
      ],
      signature: { required: true, label: 'Customer signature' },
      formFields: [
        { key: 'meter_reading', label: 'Meter reading', type: 'number', required: true, min: 0 },
        { key: 'outcome', label: 'Outcome', type: 'select', required: true, options: ['Fixed', 'Parts needed'] },
      ],
      maxCaptureAgeMinutes: 60,
    });
    const issues = evaluateEvidence(
      r,
      {
        attachments: [
          { mimeType: 'image/jpeg', slot: 'before', captureSource: 'CAMERA', capturedAt: minsAgo(40) },
          { mimeType: 'image/jpeg', slot: 'after', captureSource: 'CAMERA', capturedAt: minsAgo(5) },
        ],
        evidence: {
          location: { ...NEAR, accuracyMeters: 12, capturedAt: minsAgo(2) },
          signature: { attachmentId: 'att-1', signedName: 'R. Sharma' },
          formValues: { meter_reading: 1234, outcome: 'Fixed' },
        },
        submittedAt: NOW,
      },
      NOW,
    );
    expect(issues).toEqual([]);
  });

  it('flags outside geofence, poor accuracy and missing location', () => {
    const r = rules({ location: { geofence: { ...SITE, radiusMeters: 100 }, maxAccuracyMeters: 30 } });
    const far = evaluateEvidence(r, { attachments: [], evidence: { location: { ...FAR, accuracyMeters: 80 } } }, NOW);
    expect(far.map((i) => i.code)).toEqual(['EVIDENCE_LOCATION_ACCURACY', 'EVIDENCE_OUTSIDE_GEOFENCE']);
    const none = evaluateEvidence(r, { attachments: [], evidence: null }, NOW);
    expect(none.map((i) => i.code)).toEqual(['EVIDENCE_LOCATION_REQUIRED']);
  });

  it('enforces slot counts, image type, live capture and before/after order', () => {
    const r = rules({
      photoSlots: [
        { key: 'before', liveCaptureOnly: true },
        { key: 'after', minCount: 2 },
      ],
    });
    const issues = evaluateEvidence(
      r,
      {
        attachments: [
          { mimeType: 'image/png', slot: 'before', captureSource: 'GALLERY', capturedAt: minsAgo(1) },
          { mimeType: 'application/pdf', slot: 'after', capturedAt: minsAgo(10) },
        ],
        evidence: null,
      },
      NOW,
    );
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'EVIDENCE_LIVE_CAPTURE_REQUIRED',
        'EVIDENCE_SLOT_MISSING',
        'EVIDENCE_SLOT_NOT_IMAGE',
        'EVIDENCE_BEFORE_AFTER_ORDER',
      ]),
    );
  });

  it('enforces capture age and rejects future timestamps', () => {
    const r = rules({ photoSlots: [{ key: 'proof' }], maxCaptureAgeMinutes: 30 });
    const old = evaluateEvidence(r, { attachments: [{ mimeType: 'image/jpeg', slot: 'proof', capturedAt: minsAgo(45) }], evidence: null, submittedAt: NOW }, NOW);
    expect(old.map((i) => i.code)).toEqual(['EVIDENCE_CAPTURE_TOO_OLD']);
    const future = evaluateEvidence(r, { attachments: [{ mimeType: 'image/jpeg', slot: 'proof', capturedAt: minsAgo(-30) }], evidence: null, submittedAt: NOW }, NOW);
    expect(future.map((i) => i.code)).toEqual(['EVIDENCE_CAPTURE_TIME_FUTURE']);
    const missing = evaluateEvidence(r, { attachments: [{ mimeType: 'image/jpeg', slot: 'proof' }], evidence: null, submittedAt: NOW }, NOW);
    expect(missing.map((i) => i.code)).toEqual(['EVIDENCE_CAPTURE_TIME_MISSING']);
  });

  it('validates signature and form field values', () => {
    const r = rules({
      signature: {},
      formFields: [
        { key: 'qty', type: 'number', required: true, min: 1, max: 10 },
        { key: 'safe', label: 'Area safe', type: 'boolean', required: true },
        { key: 'done_on', type: 'date' },
      ],
    });
    const issues = evaluateEvidence(
      r,
      { attachments: [], evidence: { formValues: { qty: 50, safe: false, done_on: '10/12/2026' } } },
      NOW,
    );
    expect(issues.map((i) => i.code)).toEqual([
      'EVIDENCE_SIGNATURE_REQUIRED',
      'EVIDENCE_FIELD_INVALID',
      'EVIDENCE_FIELD_INVALID',
      'EVIDENCE_FIELD_INVALID',
    ]);
  });

  it('sanitizes unknown keys and oversized values out of submitted evidence', () => {
    const ev = sanitizeEvidence({
      location: { latitude: 1, longitude: 2, extra: 'x' },
      formValues: { ok: 'a'.repeat(3000), 'Bad Key': 1, nested: { a: 1 } },
      hacker: true,
    });
    expect(ev).toEqual({
      location: { latitude: 1, longitude: 2, accuracyMeters: null, capturedAt: null },
      formValues: { ok: 'a'.repeat(2000) },
    });
    expect(sanitizeEvidence('nope')).toBeNull();
  });
});
