/**
 * Evidence v2 on mobile: rules parsing (no site coordinates in app state), draft checks mirroring the server,
 * and the proof request body.
 */
import {CompletionReadinessSchema, EvidenceRulesSchema} from '../../../src/features/tasks/api/unit11Schemas';
import {
  checkEvidenceDraft,
  emptyEvidenceDraft,
  evidencePayload,
  slotAttachments,
  slotCandidates,
  toggleSlotFile,
  type EvidenceDraft,
} from '../../../src/features/tasks/collab/evidenceDraft';

const serverRules = {
  version: 1,
  location: {required: true, geofence: {latitude: 19.07, longitude: 72.87, radiusMeters: 150}, maxAccuracyMeters: 50},
  photoSlots: [
    {key: 'before', label: 'Before', required: true, minCount: 1, liveCaptureOnly: false, selfie: false},
    {key: 'after', label: 'After', required: false, minCount: 0, liveCaptureOnly: false, selfie: false},
  ],
  signature: null,
  formFields: [
    {key: 'meter', label: 'Meter reading', type: 'number', required: true, min: 0, max: 99999},
    {key: 'safe', label: 'Site left safe', type: 'boolean', required: true},
    {key: 'shift', label: 'Shift', type: 'select', required: false, options: ['Day', 'Night']},
  ],
  maxCaptureAgeMinutes: null,
  requireApproval: true,
  retentionDays: null,
};

const files = [
  {id: 'img1', originalFileName: 'pump.jpg', mimeType: 'image/jpeg', sizeBytes: 1000},
  {id: 'doc1', originalFileName: 'sheet.pdf', mimeType: 'application/pdf', sizeBytes: 2000},
];

describe('evidence rules on mobile', () => {
  it('drops the site coordinates and keeps only radius and accuracy', () => {
    const rules = EvidenceRulesSchema.parse(serverRules);
    expect(rules.location).toEqual({required: true, geofenceRadiusMeters: 150, maxAccuracyMeters: 50});
    expect(JSON.stringify(rules)).not.toContain('72.87');
  });

  it('readiness carries the rules without coordinates', () => {
    const r = CompletionReadinessSchema.parse({
      taskId: 't1',
      canComplete: false,
      canSubmitForApproval: false,
      requiresApprovalFlow: false,
      actionRequired: 'BLOCKED',
      blockers: [],
      summary: {
        checklistsRemaining: 0,
        checklistApprovalsPending: 0,
        blockingDependencies: 0,
        locationVerified: true,
        proofSatisfied: false,
        missingCustomFields: 0,
        approvalStatus: 'NONE',
        clientApprovalStatus: 'NOT_REQUESTED',
      },
      proof: {required: true, verificationMode: 'MANUAL_REVIEW', status: 'NONE', version: null, evidenceRules: serverRules},
    });
    expect(r.proof?.evidenceRules?.formFields).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain('19.07');
  });

  it('names the first gap the way the server would', () => {
    const rules = EvidenceRulesSchema.parse(serverRules);
    let d = emptyEvidenceDraft();
    expect(checkEvidenceDraft(rules, d, files)).toBe('Capture your location first.');
    d = {...d, location: {latitude: 19.07, longitude: 72.87, accuracyMeters: 80, capturedAt: '2026-12-11T10:00:00Z'}};
    expect(checkEvidenceDraft(rules, d, files)).toMatch(/within 50 m/);
    d = {...d, location: {latitude: 19.07, longitude: 72.87, accuracyMeters: 12, capturedAt: '2026-12-11T10:00:00Z'}};
    expect(checkEvidenceDraft(rules, d, files)).toBe('Meter reading is required.');
    d = {...d, answers: {meter: 'abc'}};
    expect(checkEvidenceDraft(rules, d, files)).toBe('Meter reading must be a number.');
    d = {...d, answers: {meter: '4812'}};
    expect(checkEvidenceDraft(rules, d, files)).toBe('Site left safe must be confirmed.');
    d = {...d, answers: {meter: '4812', safe: true}};
    expect(checkEvidenceDraft(rules, d, files)).toBe('Before: 1 photo(s) needed, 0 chosen.');
    d = toggleSlotFile(d, 'before', 'img1');
    expect(checkEvidenceDraft(rules, d, files)).toBeNull();
  });

  it('builds typed form values, location and slot photos for the request', () => {
    const rules = EvidenceRulesSchema.parse(serverRules);
    let d: EvidenceDraft = {
      ...emptyEvidenceDraft(),
      location: {latitude: 19.07, longitude: 72.87, accuracyMeters: 12, capturedAt: '2026-12-11T10:00:00Z'},
      answers: {meter: '4812', safe: true, shift: ''},
    };
    d = toggleSlotFile(d, 'before', 'img1');
    expect(evidencePayload(rules, d)).toEqual({
      location: {latitude: 19.07, longitude: 72.87, accuracyMeters: 12, capturedAt: '2026-12-11T10:00:00Z'},
      formValues: {meter: 4812, safe: true},
    });
    expect(slotAttachments(d, files)).toEqual([
      {attachmentId: 'img1', originalFileName: 'pump.jpg', mimeType: 'image/jpeg', sizeBytes: 1000, mediaType: 'PHOTO', slot: 'before', captureSource: 'FILE'},
    ]);
    expect(slotCandidates(files).map(f => f.id)).toEqual(['img1']);
  });

  it('a file sits in one slot at most', () => {
    let d = toggleSlotFile(emptyEvidenceDraft(), 'before', 'img1');
    d = toggleSlotFile(d, 'after', 'img1');
    expect(d.slots).toEqual({before: [], after: ['img1']});
    d = toggleSlotFile(d, 'after', 'img1');
    expect(d.slots.after).toEqual([]);
  });

  it('says plainly what this build cannot capture', () => {
    const live = EvidenceRulesSchema.parse({
      ...serverRules,
      location: null,
      formFields: [],
      photoSlots: [{key: 'selfie', label: 'Selfie', required: true, minCount: 1, liveCaptureOnly: true, selfie: true}],
    });
    expect(checkEvidenceDraft(live, emptyEvidenceDraft(), files)).toMatch(/camera.*web app/);
    const signed = EvidenceRulesSchema.parse({...serverRules, location: null, formFields: [], photoSlots: [], signature: {required: true, label: 'Customer signature'}});
    expect(checkEvidenceDraft(signed, emptyEvidenceDraft(), files)).toMatch(/Customer signature must be signed on the web app/);
    expect(evidencePayload(signed, emptyEvidenceDraft())).toBeUndefined();
  });
});
