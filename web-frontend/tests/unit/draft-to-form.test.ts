import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { TaskDraft } from '../../src/lib/api/ai-tasks.api.ts';
import { composeDraftDescription, draftProofToForm, draftToFormPatch, filledSummary, instructionFromForm } from '../../src/lib/tasks/draft-to-form.ts';

const draft = (over: Partial<TaskDraft> = {}): TaskDraft => ({
  ref: 'T1',
  title: 'Prepare Q1 sales deck',
  description: 'Deck for the board.',
  objectives: ['Show growth'],
  deliverables: ['Slides'],
  acceptanceCriteria: ['Reviewed by Priya'],
  assigneeIds: ['u1', 'u2'],
  projectId: 'p1',
  departmentId: 'd1',
  priority: 'HIGH',
  taskType: 'TASK',
  startDate: '2026-12-14',
  dueDate: '2026-12-18',
  dueTime: null,
  estimatedMinutes: 90,
  labelIds: ['l1'],
  newTags: [' sales ', ''],
  checklist: ['Collect data', ' ', 'Draft slides'],
  subtasks: [{ title: 'Charts', assigneeId: 'u2', dueDate: '2026-12-17', priority: 'NONE' }],
  dependsOn: [],
  recurrence: { type: 'WEEKLY', interval: 1, daysOfWeek: ['MON', 'FRI'], dayOfMonth: null, endDate: null, count: 6 },
  customFieldValues: [{ customFieldId: 'cf1', value: 'North' }, { customFieldId: 'cf2', value: '' }],
  proof: { photo: false, beforeAfter: true, location: true, signature: false, note: true, approval: false },
  warnings: [],
  ...over,
});

describe('draftToFormPatch', () => {
  it('carries every draft field into the form, dropping nothing', () => {
    const p = draftToFormPatch(draft(), '18:00');
    assert.strictEqual(p.title, 'Prepare Q1 sales deck');
    assert.match(p.description, /Deck for the board\.\n\n\*\*Objectives\*\*\n- Show growth/);
    assert.match(p.description, /\*\*Acceptance criteria\*\*\n- \[ \] Reviewed by Priya/);
    assert.strictEqual(p.priority, 'HIGH');
    assert.strictEqual(p.projectId, 'p1');
    assert.deepStrictEqual(p.departmentIds, ['d1']);
    assert.deepStrictEqual(p.assigneeIds, ['u1', 'u2']);
    assert.strictEqual(p.startDate, '2026-12-14');
    assert.strictEqual(p.dueDate, '2026-12-18');
    assert.strictEqual(p.dueTime, '18:00', 'workspace default time when the draft has none');
    assert.strictEqual(p.estimatedMinutes, '90');
    assert.deepStrictEqual(p.labelIds, ['l1']);
    assert.deepStrictEqual(p.newTags, ['sales']);
    assert.deepStrictEqual(p.checklists[0].items.map((i) => i.title), ['Collect data', 'Draft slides']);
    assert.deepStrictEqual(p.subtasks, [{ title: 'Charts', assigneeId: 'u2', dueDate: '2026-12-17' }]);
    assert.deepStrictEqual(p.customFieldValues, { cf1: 'North' });
    assert.deepStrictEqual(p.recurrence, { type: 'WEEKLY', frequency: 1, daysOfWeek: [1, 5], dayOfMonth: 18, endMode: 'COUNT', endsAt: '', maxOccurrences: 6 });
    assert.ok(p.proof);
    assert.deepStrictEqual(
      p.filled,
      ['title', 'description', 'priority', 'project', 'department', 'assignees', 'startDate', 'dueDate', 'estimate', 'tags', 'checklist', 'subtasks', 'recurrence', 'customFields', 'proof'],
    );
  });

  it('leaves the form alone where the draft has no opinion', () => {
    const p = draftToFormPatch(
      draft({ priority: 'NONE', projectId: null, departmentId: null, assigneeIds: [], dueDate: null, startDate: null, recurrence: null, proof: null, estimatedMinutes: null }),
      '18:00',
    );
    assert.strictEqual(p.priority, null);
    assert.strictEqual(p.projectId, null);
    assert.strictEqual(p.departmentIds, null);
    assert.strictEqual(p.assigneeIds, null);
    assert.strictEqual(p.dueTime, null, 'no due date, no time');
    assert.strictEqual(p.recurrence, null);
    assert.strictEqual(p.proof, null);
    assert.ok(!p.filled.includes('assignees'));
  });

  it('keeps an explicit due time', () => {
    assert.strictEqual(draftToFormPatch(draft({ dueTime: '09:30' }), '18:00').dueTime, '09:30');
  });
});

describe('draftProofToForm (mirrors the server proofToTaskFields)', () => {
  it('maps before/after, site and note to rules and types', () => {
    const p = draftProofToForm({ photo: false, beforeAfter: true, location: true, signature: false, note: true, approval: false })!;
    assert.deepStrictEqual(p.completionProofTypes, ['PHOTO', 'COMMENT']);
    assert.strictEqual(p.completionProofMode, 'ALL_SELECTED');
    assert.strictEqual(p.completionProofMinAttachments, 0);
    assert.deepStrictEqual(p.completionEvidenceRules?.photoSlots.map((s) => s.key), ['before', 'after']);
    assert.deepStrictEqual(p.completionEvidenceRules?.location, { required: true, geofence: null, maxAccuracyMeters: null });
  });

  it('a plain photo needs one attachment and no rules', () => {
    const p = draftProofToForm({ photo: true, beforeAfter: false, location: false, signature: false, note: false, approval: false })!;
    assert.strictEqual(p.completionProofMinAttachments, 1);
    assert.strictEqual(p.completionEvidenceRules, null);
  });

  it('no flags means no proof', () => {
    assert.strictEqual(draftProofToForm({ photo: false, beforeAfter: false, location: false, signature: false, note: false, approval: false }), null);
    assert.strictEqual(draftProofToForm(null), null);
  });
});

describe('helpers', () => {
  it('summarises filled fields', () => {
    assert.strictEqual(filledSummary(['title']), 'title');
    assert.strictEqual(filledSummary(['title', 'assignees', 'dueDate']), 'title, assignees and due date');
    assert.strictEqual(filledSummary(['title', 'assignees', 'dueDate', 'checklist', 'tags', 'proof']), 'title, assignees, due date, checklist and 2 more');
  });

  it('builds the instruction from title and description', () => {
    assert.strictEqual(instructionFromForm('  Call Priya ', ''), 'Call Priya');
    assert.strictEqual(instructionFromForm('Plan launch', 'next Tuesday, high priority'), 'Plan launch\nnext Tuesday, high priority');
  });

  it('composes the description without empty sections', () => {
    assert.strictEqual(composeDraftDescription({ description: '', objectives: [], deliverables: [' '], acceptanceCriteria: [] }), '');
  });
});
