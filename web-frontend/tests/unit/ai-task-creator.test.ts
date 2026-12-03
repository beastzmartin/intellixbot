import test from 'node:test';
import assert from 'node:assert/strict';
import {
  audioUploadProblem,
  blankDraft,
  clearFieldWarnings,
  deadlineLabel,
  draftsToCreate,
  formatClock,
  hasBlockingIssue,
  levelFromSamples,
  localWarnings,
  mergeWarnings,
  namesSummary,
  pickRecordingMime,
  pushLevel,
  recurrenceLabel,
  withoutDraft,
} from '../../src/lib/tasks/ai-task-creator.ts';

const ctx = {
  today: '2026-12-03',
  customFields: [{ id: 'f1', name: 'Cost centre', fieldType: 'TEXT', isRequired: true, options: [] }],
};
const draft = (over: Record<string, unknown> = {}) => ({ ...blankDraft([]), title: 'Design page', ...over }) as ReturnType<typeof blankDraft>;

test('local checks flag what is missing while the person edits', () => {
  const codes = localWarnings(draft({ title: ' ' }), ctx).map((w) => `${w.code}:${w.severity}`);
  assert.deepEqual(codes, ['MISSING_TITLE:error', 'MISSING_ASSIGNEE:warning', 'MISSING_DUE_DATE:warning', 'MISSING_REQUIRED_FIELD:error']);
  const ok = localWarnings(draft({ assigneeIds: ['u1'], dueDate: '2026-12-05', customFieldValues: [{ customFieldId: 'f1', value: 'CC-1' }] }), ctx);
  assert.deepEqual(ok, []);
  const recurring = localWarnings(draft({ recurrence: { type: 'WEEKLY', interval: 1, daysOfWeek: [], dayOfMonth: null, endDate: null, count: null } }), ctx);
  assert.equal(recurring.find((w) => w.code === 'MISSING_DUE_DATE')!.severity, 'error');
  const past = localWarnings(draft({ dueDate: '2026-11-30', startDate: '2026-12-01' }), ctx).map((w) => w.code);
  assert.ok(past.includes('DUE_IN_PAST') && past.includes('START_AFTER_DUE'));
});

test('server notes survive local re-checks, and editing a field clears its server errors', () => {
  const server = [
    { field: 'assigneeIds', code: 'NOT_PROJECT_MEMBER', message: 'Mo cannot be assigned', severity: 'error' as const },
    { field: 'dueDate', code: 'MISSING_DUE_DATE', message: 'stale', severity: 'warning' as const },
    { field: 'instruction', code: 'AI_NOTE', message: 'No time given', severity: 'info' as const },
  ];
  const merged = mergeWarnings(server, localWarnings(draft({ assigneeIds: ['u1'], dueDate: '2026-12-05', customFieldValues: [{ customFieldId: 'f1', value: 'x' }] }), ctx));
  assert.deepEqual(merged.map((w) => w.code), ['NOT_PROJECT_MEMBER', 'AI_NOTE']);
  assert.equal(hasBlockingIssue(merged), true);
  const cleared = clearFieldWarnings(draft({ warnings: merged }), 'assigneeIds');
  assert.deepEqual(cleared.warnings.map((w) => w.code), ['AI_NOTE']);
});

test('removing or leaving out a draft also drops dependencies on it', () => {
  const t1 = draft({ ref: 'T1' });
  const t2 = draft({ ref: 'T2', dependsOn: ['T1'] });
  const t3 = draft({ ref: 'T3', dependsOn: ['T1', 'T2'] });
  assert.deepEqual(withoutDraft([t1, t2, t3], 'T1').map((d) => [d.ref, d.dependsOn]), [['T2', []], ['T3', ['T2']]]);
  assert.deepEqual(draftsToCreate([t1, t2, t3], new Set(['T2'])).map((d) => [d.ref, d.dependsOn]), [['T1', []], ['T3', ['T1']]]);
  assert.equal(blankDraft(['T1', 'T2']).ref, 'T3');
});

test('summaries read naturally', () => {
  const members = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Mo' }, { id: 'c', name: 'Vi' }];
  assert.equal(namesSummary([], members), 'Unassigned');
  assert.equal(namesSummary(['a', 'b', 'c'], members), 'Ana, Mo +1');
  assert.match(deadlineLabel({ dueDate: '2026-12-05', dueTime: null }, '19:00'), /^Sat,? 5 Dec · 19:00 \(default\)$/);
  assert.match(deadlineLabel({ dueDate: '2026-12-05', dueTime: '10:30' }, '19:00'), /5 Dec · 10:30$/);
  assert.equal(deadlineLabel({ dueDate: null, dueTime: null }, '19:00'), 'No deadline');
  assert.equal(recurrenceLabel({ type: 'WEEKLY', interval: 2, daysOfWeek: ['MON', 'THU'], dayOfMonth: null, endDate: null, count: 6 }), 'Every 2 weeks on Mon, Thu, 6 times');
  assert.equal(recurrenceLabel({ type: 'WEEKDAYS', interval: 1, daysOfWeek: [], dayOfMonth: null, endDate: '2027-01-31', count: null }), 'Every weekday, until 2027-01-31');
  assert.equal(recurrenceLabel(null), 'Does not repeat');
});

test('voice helpers: clock, format choice, loudness and waveform window', () => {
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(125.9), '02:05');
  assert.deepEqual(pickRecordingMime((t) => t === 'audio/mp4'), { mimeType: 'audio/mp4', extension: 'm4a' });
  assert.deepEqual(pickRecordingMime((t) => t.startsWith('audio/webm')), { mimeType: 'audio/webm;codecs=opus', extension: 'webm' });
  assert.equal(pickRecordingMime(() => false), null);
  assert.equal(levelFromSamples(new Uint8Array(64).fill(128)), 0);
  assert.equal(levelFromSamples(Uint8Array.from({ length: 64 }, (_, i) => (i % 2 ? 255 : 0))), 1);
  assert.deepEqual(pushLevel([0.1, 0.2], 0.3, 4), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(pushLevel([0.1, 0.2, 0.3, 0.4], 0.5, 4), [0.2, 0.3, 0.4, 0.5]);
});

test('audio uploads are checked before they are sent', () => {
  assert.equal(audioUploadProblem({ size: 0, type: 'audio/mpeg', name: 'a.mp3' }, 1000), 'This file is empty.');
  assert.match(audioUploadProblem({ size: 30 * 1048576, type: 'audio/mpeg', name: 'a.mp3' }, 25 * 1048576)!, /larger than 25 MB/);
  assert.match(audioUploadProblem({ size: 10, type: 'application/pdf', name: 'a.pdf' }, 1000)!, /Choose an audio file/);
  assert.equal(audioUploadProblem({ size: 10, type: '', name: 'note.m4a' }, 1000), null);
  assert.equal(audioUploadProblem({ size: 10, type: 'audio/webm', name: 'blob' }, 1000), null);
});
