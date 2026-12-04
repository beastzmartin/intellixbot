/**
 * Repo unit 11: recurrence form round trip, server next dates, reminder rules,
 * readiness → steps, proof validation, location capture → verify body.
 */
import {
  CompletionReadinessSchema,
  CompletionProofsSchema,
  LocationVerificationSchema,
  MaybeRecurrenceSchema,
  RemindersWithLogsSchema,
  ResolvedTemplateSchema,
} from '../../../src/features/tasks/api/unit11Schemas';
import {
  attachmentsNeeded,
  checkProof,
  describeRequirement,
  explainScheduled,
  locationStatusLabel,
  missingProofTypes,
  proofRequirementFrom,
  proofStatusLabel,
  remindersBody,
  stepsFromReadiness,
} from '../../../src/features/tasks/collab/completionRules';
import {bodyFromForm, describeRule, emptyForm, formFromRule, serverNextDates, validateForm} from '../../../src/features/tasks/collab/recurrenceForm';
import {getLocationAdapter, normaliseReading, setLocationAdapter, verifyBodyFor} from '../../../src/infrastructure/location/locationAdapter';

const rule = {
  id: 'r1',
  sourceTaskId: 't1',
  recurrenceType: 'WEEKLY',
  frequency: 2,
  intervalDays: null,
  daysOfWeek: 'WED,MON',
  dayOfMonth: null,
  monthDayPolicy: 'CLAMP',
  endMode: 'COUNT',
  timezone: 'Asia/Kolkata',
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: null,
  maxOccurrences: 10,
  occurrenceCount: 2,
  nextOccurrenceAt: '2026-12-09T04:30:00.000Z',
  lastOccurrenceAt: null,
  behavior: 'SCHEDULE_BASED',
  status: 'ACTIVE',
  skipMissedOccurrences: false,
};

describe('recurrence', () => {
  it('round-trips a stored rule through the form into the DTO body', () => {
    const form = formFromRule(rule);
    expect(form.daysOfWeek).toEqual(['WED', 'MON']);
    const body = bodyFromForm(form, 'Asia/Kolkata');
    expect(body).toMatchObject({
      recurrenceType: 'WEEKLY',
      frequency: 2,
      daysOfWeek: 'MON,WED',
      intervalDays: null,
      dayOfMonth: null,
      endMode: 'COUNT',
      maxOccurrences: 10,
      endsAt: null,
      timezone: 'Asia/Kolkata',
    });
    expect(body).not.toHaveProperty('editScope');
    expect(bodyFromForm(form, 'UTC', 'THIS_AND_FOLLOWING').editScope).toBe('THIS_AND_FOLLOWING');
  });

  it('validates against the DTO limits', () => {
    const f = {...emptyForm(), recurrenceType: 'WEEKLY' as const, daysOfWeek: []};
    expect(validateForm(f, '2026-12-03').map(i => i.field)).toEqual(['daysOfWeek']);
    expect(validateForm({...emptyForm(), recurrenceType: 'CUSTOM', intervalDays: '0'}, '2026-12-03')[0]?.field).toBe('intervalDays');
    expect(validateForm({...emptyForm(), recurrenceType: 'DAILY', frequency: '366'}, '2026-12-03')[0]?.field).toBe('frequency');
    expect(validateForm({...emptyForm(), recurrenceType: 'DAILY', endMode: 'COUNT', maxOccurrences: '501'}, '2026-12-03')[0]?.field).toBe('maxOccurrences');
    expect(validateForm({...emptyForm(), recurrenceType: 'DAILY', endMode: 'UNTIL_DATE', endsOn: '2026-12-01'}, '2026-12-03')[0]?.message).toMatch(/past/);
    expect(validateForm({...emptyForm(), recurrenceType: 'MONTHLY', dayOfMonth: '32'}, '2026-12-03')[0]?.field).toBe('dayOfMonth');
    expect(validateForm({...emptyForm(), recurrenceType: 'WEEKDAYS'}, '2026-12-03')).toEqual([]);
  });

  it('clears fields that do not apply to the chosen type', () => {
    const body = bodyFromForm({...formFromRule(rule), recurrenceType: 'CUSTOM', intervalDays: '10'}, 'UTC');
    expect(body).toMatchObject({frequency: 1, intervalDays: 10, daysOfWeek: null});
  });

  it('describes rules in plain language', () => {
    expect(describeRule(rule)).toBe('Every 2 weeks on Mon, Wed, 10 times');
    expect(describeRule({...rule, recurrenceType: 'CUSTOM', intervalDays: 3, endMode: 'NEVER', status: 'PAUSED'})).toBe('Every 3 days (paused)');
    expect(describeRule({...rule, recurrenceType: 'DAILY', frequency: 1, behavior: 'COMPLETION_BASED', endMode: 'NEVER'})).toBe('Every day after completion');
  });

  it('shows only server-supplied next dates, at most five, never computed', () => {
    expect(serverNextDates(rule)).toEqual(['2026-12-09T04:30:00.000Z']);
    expect(serverNextDates({...rule, status: 'PAUSED'})).toEqual([]);
    expect(serverNextDates({...rule, upcomingOccurrences: ['a', 'b', 'c', 'd', 'e', 'f']})).toHaveLength(5);
    expect(serverNextDates({...rule, nextOccurrenceAt: null})).toEqual([]);
  });

  it('parses "no rule" answers', () => {
    expect(MaybeRecurrenceSchema.parse(null)).toBeNull();
    expect(MaybeRecurrenceSchema.parse({})).toBeNull();
    expect(MaybeRecurrenceSchema.parse(rule)?.id).toBe('r1');
  });
});

describe('reminders', () => {
  it('builds only the types the server honours, deduplicated and in range', () => {
    expect(remindersBody([60, 0, 60, 50_000, -5])).toEqual([{reminderType: 'AT_DUE_DATE'}, {reminderType: 'BEFORE_DUE_DATE', offsetMinutes: 60}]);
  });

  it('explains what the server actually scheduled', () => {
    const r = (o: number, status = 'PENDING') => ({offsetMinutes: o, status, isOverdueReminder: false});
    expect(explainScheduled([0, 60], [r(0), r(60)], true)).toBeNull();
    expect(explainScheduled([0, 60, 1440], [r(0), r(60)], true)).toMatch(/kept 2 of 3/);
    expect(explainScheduled([15], [r(1440)], true)).toMatch(/default reminders/);
    expect(explainScheduled([15], [], true)).toMatch(/did not schedule/);
    expect(explainScheduled([15], [], false)).toMatch(/due date/);
    expect(explainScheduled([15], [], true, false)).toMatch(/assigned/);
  });

  it('parses reminders with delivery logs and drops error internals', () => {
    const parsed = RemindersWithLogsSchema.parse({
      reminders: [{id: 'r', reminderType: 'BEFORE_DUE_DATE', scheduledAt: '2026-12-09T03:30:00Z', offsetMinutes: 60, channels: 'IN_APP', status: 'PENDING', userId: 'u'}],
      deliveryLogs: [{id: 'l', reminderId: 'r', channel: 'WHATSAPP', status: 'FAILED', errorMessage: 'provider secret detail', metadata: '{"to":"+91"}', createdAt: '2026-12-09T03:30:00Z'}],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/provider secret|\+91/);
  });
});

const readiness = (over: object) =>
  CompletionReadinessSchema.parse({
    taskId: 't1',
    canComplete: false,
    canSubmitForApproval: false,
    requiresApprovalFlow: false,
    actionRequired: 'BLOCKED',
    blockers: [],
    summary: {checklistsRemaining: 0, checklistApprovalsPending: 0, blockingDependencies: 0, locationVerified: true, proofSatisfied: true, missingCustomFields: 0, approvalStatus: 'NONE', clientApprovalStatus: 'NOT_REQUESTED'},
    ...over,
  });

describe('completion readiness', () => {
  it('maps server next actions to steps in order', () => {
    const r = readiness({
      blockers: [
        {code: 'COMPLETION_PROOF_REQUIRED', category: 'COMPLETION_PROOF', title: 'Proof', message: 'Upload a photo', nextAction: 'SUBMIT_PROOF', metadata: {mode: 'ANY_ONE', requiredTypes: ['PHOTO', 'COMMENT'], minAttachments: 1}},
        {code: 'LOCATION_VERIFICATION_REQUIRED', category: 'LOCATION', title: 'Location', message: 'Verify', nextAction: 'VERIFY_LOCATION'},
        {code: 'TASK_APPROVAL_PENDING', category: 'APPROVAL', title: 'Approval', message: 'Waiting', nextAction: 'AWAIT_APPROVAL', metadata: {approvalRequestId: 'apr-1'}},
        {code: 'DEPENDENCY_INCOMPLETE', category: 'DEPENDENCIES', title: 'Deps', message: 'Blocked', nextAction: 'COMPLETE_DEPENDENCIES'},
        {code: 'FUTURE', category: 'NEW', title: 'New', message: 'Something new', nextAction: 'SOMETHING_NEW'},
      ],
    });
    expect(stepsFromReadiness(r).map(s => s.kind)).toEqual(['submit_proof', 'verify_location', 'await_approval', 'info', 'info']);
    const awaiting = stepsFromReadiness(r)[2];
    expect(awaiting?.kind === 'await_approval' && awaiting.approvalRequestId).toBe('apr-1');
  });

  it('offers complete only when the server allows it', () => {
    expect(stepsFromReadiness(readiness({canComplete: true, actionRequired: 'COMPLETE'}))).toEqual([{kind: 'complete'}]);
    expect(stepsFromReadiness(readiness({actionRequired: 'ALREADY_DONE', canComplete: true}))).toEqual([{kind: 'already_done'}]);
    expect(
      stepsFromReadiness(readiness({canSubmitForApproval: true, actionRequired: 'SUBMIT_FOR_APPROVAL', blockers: [{code: 'APPROVAL_SUBMISSION_REQUIRED', category: 'APPROVAL', title: 'A', message: 'm', nextAction: 'SUBMIT_FOR_APPROVAL'}]}))[0]?.kind,
    ).toBe('request_approval');
  });
});

describe('proof rules mirror the server', () => {
  const blocker = {code: 'X', category: 'COMPLETION_PROOF', title: 't', message: 'Show the fixed pipe', nextAction: 'SUBMIT_PROOF', metadata: {mode: 'ANY_ONE', requiredTypes: ['PHOTO', 'COMMENT'], minAttachments: 1}};
  const req = proofRequirementFrom(blocker);
  const photo = {attachmentId: 'a', originalFileName: 'p.jpg', mimeType: 'image/jpeg', sizeBytes: 10, mediaType: 'PHOTO' as const};

  it('describes what is required', () => {
    expect(describeRequirement(req)).toBe('Add a photo or a note (at least 1 file).');
  });

  it('accepts a note alone in ANY_ONE mode with a textual type (server attachmentsNeeded = 0)', () => {
    expect(attachmentsNeeded(['PHOTO', 'COMMENT'], 'ANY_ONE', 1, 0)).toBe(0);
    expect(checkProof(req, {notes: 'Done', externalUrl: '', attachments: []})).toBeNull();
  });

  it('requires every type in ALL_SELECTED mode', () => {
    const all = {...req, mode: 'ALL_SELECTED' as const};
    expect(checkProof(all, {notes: 'Done', externalUrl: '', attachments: []})).toMatch(/at least 1 file/);
    expect(checkProof(all, {notes: '', externalUrl: '', attachments: [photo]})).toMatch(/Still missing: a note/);
    expect(checkProof(all, {notes: 'ok', externalUrl: '', attachments: [photo]})).toBeNull();
  });

  it('refuses empty or mismatched proof', () => {
    expect(checkProof(req, {notes: '', externalUrl: '', attachments: []})).toMatch(/Add a note/);
    expect(checkProof({...req, types: ['PHOTO'], minAttachments: 0}, {notes: '', externalUrl: '', attachments: [{...photo, mimeType: 'application/pdf', mediaType: 'DOCUMENT'}]})).toMatch(/does not match/);
    expect(checkProof(req, {notes: 'x', externalUrl: 'ftp://x', attachments: []})).toMatch(/http/);
    expect(missingProofTypes(['LINK'], {notes: 'see https://x.test/a', externalUrl: '', attachments: []})).toEqual([]);
  });

  it('keeps pending review distinct from accepted proof', () => {
    expect(proofStatusLabel('SUBMITTED').label).toBe('Waiting for review');
    expect(proofStatusLabel('APPROVED').label).toBe('Accepted');
    expect(proofStatusLabel('SUBMITTED_FOR_REVIEW').label).toBe('Waiting for review');
    expect(proofStatusLabel('PENDING').label).toBe('Proof needed');
    expect(locationStatusLabel('EXCEPTION_REQUESTED').tone).toBe('info');
    expect(locationStatusLabel('EXCEPTION_APPROVED').tone).toBe('success');
  });

  it('parses proofs without storage keys', () => {
    const p = CompletionProofsSchema.parse([
      {id: 'p', version: 2, proofType: 'PHOTO', submittedById: 'u', submittedAt: '2026-12-03T10:00:00Z', status: 'SUBMITTED', attachments: [{...photo, storageKey: 'secret'}]},
    ]);
    expect(JSON.stringify(p)).not.toContain('secret');
  });
});

describe('location', () => {
  afterEach(() => setLocationAdapter(null));

  it('fails closed without a native module and still produces a verify body', async () => {
    expect(getLocationAdapter().isAvailable()).toBe(false);
    const c = await getLocationAdapter().captureOnce(1000);
    expect(c.kind).toBe('unavailable');
    expect(verifyBodyFor(c)).toEqual({deviceSource: 'MOBILE', failureReason: 'Device location is not available in this app build.'});
  });

  it('records a denied permission as such', () => {
    expect(verifyBodyFor({kind: 'denied'})).toEqual({deviceSource: 'MOBILE', permissionDenied: true});
  });

  it('accepts only valid readings and sends accuracy and capture time', () => {
    const now = new Date('2026-12-03T10:00:00Z');
    expect(normaliseReading({latitude: 91, longitude: 0, accuracy: 5}, now).kind).toBe('failed');
    expect(normaliseReading(null, now).kind).toBe('failed');
    const ok = normaliseReading({latitude: 12.9, longitude: 77.6, accuracy: 18, timestamp: now.getTime()}, now);
    expect(verifyBodyFor(ok)).toEqual({latitude: 12.9, longitude: 77.6, accuracyMeters: 18, capturedAt: now.toISOString(), deviceSource: 'MOBILE'});
  });

  it('uses an injected adapter (permission prompt only on Verify)', async () => {
    const captureOnce = jest.fn().mockResolvedValue({kind: 'denied'});
    setLocationAdapter({isAvailable: () => true, source: () => 'MOBILE', openSettings: async () => false, captureOnce});
    expect(captureOnce).not.toHaveBeenCalled();
    expect((await getLocationAdapter().captureOnce(5)).kind).toBe('denied');
  });

  it('never keeps exact coordinates from the server', () => {
    const v = LocationVerificationSchema.parse({id: 'v', userId: 'u', status: 'OUTSIDE_RADIUS', capturedLatitude: 1, capturedLongitude: 2, targetLatitude: 3, targetLongitude: 4, distanceMeters: 500, createdAt: 'x'});
    expect(JSON.stringify(v)).not.toMatch(/Latitude|Longitude/);
  });
});

describe('templates', () => {
  it('parses a resolve answer with editable prefill', () => {
    const r = ResolvedTemplateSchema.parse({
      template: {id: 'tp', name: 'Site visit', templateData: '{"secret":1}'},
      resolvedFields: {title: 'Visit', description: '', priority: 'HIGH', projectId: null, assigneeIds: ['u'], checklists: [{title: 'C', items: [{title: 'a', extra: 1}]}], requiresCompletionProof: true},
      warnings: ['Assignee removed: not in project'],
    });
    expect(r.resolvedFields.checklists?.[0]?.items).toEqual([{title: 'a'}]);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});
