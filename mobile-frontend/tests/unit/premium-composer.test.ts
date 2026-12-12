/**
 * Premium UI phase 2: one AI draft → the phone's New task sheet.
 */
import {TaskDraftSchema, type TaskDraft} from '../../src/features/ai/types';
import {composeDraftDescription, draftToSheet, instructionFromSheet, listSummary} from '../../src/features/tasks/editor/aiFill';

const draft = (over: Partial<TaskDraft> = {}): TaskDraft =>
  TaskDraftSchema.parse({
    ref: 'T1',
    title: ' Inspect the pump ',
    description: 'Monthly check',
    acceptanceCriteria: ['Pressure logged'],
    assigneeIds: ['u1'],
    projectId: 'p1',
    priority: 'URGENT',
    dueDate: '2026-12-15',
    dueTime: null,
    estimatedMinutes: 30,
    labelIds: ['l1'],
    checklist: ['Valve', ' ', 'Seal'],
    subtasks: [{title: 'Order parts', assigneeId: null, dueDate: null}],
    recurrence: {type: 'WEEKLY', interval: 2, daysOfWeek: ['MON', 'THU'], dayOfMonth: null, endDate: null, count: 4},
    proof: {photo: true, note: true},
    ...over,
  });

const opts = {defaultDueTime: '18:00', timezone: 'Asia/Kolkata', canAssign: true, canLabel: true};

describe('draftToSheet', () => {
  it('keeps the proof flags through schema parsing (they were stripped before)', () => {
    expect(draft().proof).toEqual({photo: true, beforeAfter: false, location: false, signature: false, note: true, approval: false});
  });

  it('carries everything the phone form can hold', () => {
    const f = draftToSheet(draft(), opts);
    expect(f.title).toBe('Inspect the pump');
    expect(f.description).toBe('Monthly check\n\n**Acceptance criteria**\n- [ ] Pressure logged');
    expect(f.priority).toBe('URGENT');
    expect(f.projectId).toBe('p1');
    expect(f.assigneeIds).toEqual(['u1']);
    expect(f.labelIds).toEqual(['l1']);
    expect(f.dueDate).toBe('2026-12-15T18:00:00');
    expect(f.isAllDay).toBe(false);
    expect(f.dueTimezone).toBe('Asia/Kolkata');
    expect(f.advanced.estimateMinutes).toBe('30');
    expect(f.advanced.checklistItems).toEqual(['Valve', 'Seal']);
    expect(f.advanced.subtasks).toEqual(['Order parts']);
    expect(f.advanced.recurrence).toEqual({kind: 'WEEKLY', interval: 2, weekdays: [1, 4], count: 4});
    expect(f.advanced.proof).toEqual({required: true, types: ['PHOTO', 'COMMENT'], mode: 'ALL_SELECTED', prompt: ''});
    expect(f.notCarried).toEqual([]);
  });

  it('lists what the phone form cannot hold instead of dropping it silently', () => {
    const f = draftToSheet(
      draft({
        departmentId: 'd1',
        newTags: ['field'],
        customFieldValues: [{customFieldId: 'c1', value: 'x'}],
        taskType: 'BUG',
        subtasks: [{title: 'Order parts', assigneeId: 'u2', dueDate: null, priority: 'MEDIUM'}],
        recurrence: {type: 'YEARLY', interval: 1, daysOfWeek: [], dayOfMonth: null, endDate: null, count: null},
        proof: {photo: false, beforeAfter: true, location: true, signature: true, note: false, approval: true},
      }),
      opts,
    );
    expect(f.notCarried).toEqual([
      'subtask assignees and dates',
      'yearly repeat',
      'before and after photos',
      'being on site',
      'signature',
      'manager sign-off',
      'department',
      'new tags',
      'custom fields',
      'task type',
    ]);
  });

  it('respects what the person may do', () => {
    const f = draftToSheet(draft(), {...opts, canAssign: false, canLabel: false});
    expect(f.assigneeIds).toEqual([]);
    expect(f.labelIds).toEqual([]);
    expect(f.notCarried).toEqual(['assignees', 'tags']);
  });

  it('uses an explicit due time and leaves dates alone when there are none', () => {
    expect(draftToSheet(draft({dueTime: '09:15'}), opts).dueDate).toBe('2026-12-15T09:15:00');
    const none = draftToSheet(draft({dueDate: null, priority: 'NONE'}), opts);
    expect(none.dueDate).toBeNull();
    expect(none.isAllDay).toBe(true);
    expect(none.priority).toBeNull();
  });
});

describe('helpers', () => {
  it('summarises lists', () => {
    expect(listSummary([])).toBe('');
    expect(listSummary(['title'])).toBe('title');
    expect(listSummary(['a', 'b', 'c'])).toBe('a, b and c');
    expect(listSummary(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('a, b, c, d and 2 more');
  });

  it('builds the instruction and description', () => {
    expect(instructionFromSheet(' Call ', ' tomorrow ')).toBe('Call\ntomorrow');
    expect(composeDraftDescription({description: '', objectives: [], deliverables: [], acceptanceCriteria: []})).toBe('');
  });
});
