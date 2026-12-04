import {
  EMPTY_ADVANCED,
  addDays,
  advancedCount,
  advancedPayload,
  duePresetDate,
  recurrencePreview,
  requirementSummary,
  validateAdvanced,
  type AdvancedCreateState,
} from '../../../src/features/tasks/editor/advanced/advancedCreate';

const with_ = (patch: Partial<AdvancedCreateState>): AdvancedCreateState => ({...EMPTY_ADVANCED, ...patch});

describe('Full Create: due presets', () => {
  // Thursday 2026-12-03 22:30 UTC is already Friday 2026-12-04 in Asia/Kolkata.
  const now = new Date('2026-12-03T22:30:00Z');

  it('uses the workspace timezone for today', () => {
    expect(duePresetDate('today', now, 'UTC')).toBe('2026-12-03');
    expect(duePresetDate('today', now, 'Asia/Kolkata')).toBe('2026-12-04');
  });

  it('tomorrow and next Monday', () => {
    expect(duePresetDate('tomorrow', now, 'UTC')).toBe('2026-12-04');
    expect(duePresetDate('next_week', now, 'UTC')).toBe('2026-12-07');
    // On a Monday "next week" is the following Monday, not today.
    expect(duePresetDate('next_week', new Date('2026-12-07T09:00:00Z'), 'UTC')).toBe('2026-12-14');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('Full Create: recurrence preview', () => {
  it('reads naturally', () => {
    expect(recurrencePreview({kind: 'NONE', interval: 1, weekdays: [], count: null}, null)).toBe('');
    expect(recurrencePreview({kind: 'DAILY', interval: 1, weekdays: [], count: null}, null)).toBe('Every day');
    expect(recurrencePreview({kind: 'WEEKLY', interval: 2, weekdays: [4, 1], count: 10}, null)).toBe('Every 2 weeks on Mon and Thu, 10 times');
    expect(recurrencePreview({kind: 'MONTHLY', interval: 1, weekdays: [], count: null}, '2026-12-22')).toBe('Every month on the 22nd');
    expect(recurrencePreview({kind: 'MONTHLY', interval: 3, weekdays: [], count: 1}, '2026-12-11')).toBe('Every 3 months on the 11th, 1 time');
  });
});

describe('Full Create: validation', () => {
  it('accepts an untouched form', () => {
    expect(validateAdvanced(EMPTY_ADVANCED, null)).toEqual([]);
  });

  it('flags impossible combinations', () => {
    const fields = (s: AdvancedCreateState, due: string | null): string[] => validateAdvanced(s, due).map(i => i.field);
    expect(fields(with_({startDate: '2026-12-10'}), '2026-12-05')).toContain('startDate');
    expect(fields(with_({estimateMinutes: '0'}), null)).toContain('estimatedMinutes');
    expect(fields(with_({reminderOffsets: [15]}), null)).toContain('reminders');
    expect(fields(with_({recurrence: {kind: 'WEEKLY', interval: 1, weekdays: [], count: null}}), '2026-12-05')).toContain('recurrenceRule');
    expect(fields(with_({recurrence: {kind: 'DAILY', interval: 1, weekdays: [], count: null}}), null)).toContain('recurrenceRule');
    expect(fields(with_({location: {...EMPTY_ADVANCED.location, mode: 'COMPLETION'}}), null)).toContain('locationVerificationConfig');
    expect(fields(with_({proof: {required: true, types: [], mode: 'ANY_ONE', prompt: ''}}), null)).toContain('completionProofTypes');
    expect(fields(with_({approval: {required: false, submitOnCreate: true}}), null)).toContain('submitForApprovalOnCreate');
  });
});

describe('Full Create: payload', () => {
  it('sends nothing for untouched sections', () => {
    expect(advancedPayload(EMPTY_ADVANCED, {dueDate: null, timezone: null})).toEqual({});
  });

  it('maps every section to CreateTaskDto fields', () => {
    const s = with_({
      startDate: '2026-12-04',
      estimateMinutes: '90',
      reminderOffsets: [60, 0, 60],
      subtasks: ['Buy parts', '  '],
      checklistItems: ['Photo of meter'],
      recurrence: {kind: 'WEEKLY', interval: 1, weekdays: [3, 1], count: 5},
      dependencies: [{taskId: 't1', title: 'Survey', direction: 'BLOCKED_BY'}],
      watcherIds: ['u2', 'u2'],
      location: {mode: 'START_AND_COMPLETION', latitude: 12.97, longitude: 77.59, radiusMeters: 100, label: 'Site A'},
      proof: {required: true, types: ['PHOTO', 'COMMENT'], mode: 'ALL_SELECTED', prompt: ' Show the meter '},
      approval: {required: true, submitOnCreate: false},
    });
    const p = advancedPayload(s, {dueDate: '2026-12-09', timezone: 'Asia/Kolkata'});
    expect(p.startDate).toBe('2026-12-04');
    expect(p.estimatedMinutes).toBe(90);
    expect(p.reminders).toEqual([
      {reminderType: 'AT_DUE_DATE', offsetMinutes: 0, timezone: 'Asia/Kolkata'},
      {reminderType: 'BEFORE_DUE_DATE', offsetMinutes: 60, timezone: 'Asia/Kolkata'},
    ]);
    expect(p.subtasks).toEqual([{title: 'Buy parts'}]);
    expect(p.checklists).toEqual([{title: 'Checklist', items: [{title: 'Photo of meter'}]}]);
    expect(p.recurrenceRule).toMatchObject({recurrenceType: 'WEEKLY', frequency: 1, daysOfWeek: 'MON,WED', endMode: 'COUNT', maxOccurrences: 5});
    expect(p.dependencies).toEqual([{taskId: 't1', direction: 'BLOCKED_BY'}]);
    expect(p.watcherIds).toEqual(['u2']);
    expect(p.requiresLocationVerification).toBe(true);
    expect(p.locationVerificationConfig).toEqual({
      version: 2,
      mode: 'START_AND_COMPLETION',
      site: {name: 'Site A', latitude: 12.97, longitude: 77.59, radiusMeters: 100},
      checkpoints: [],
    });
    expect(p).toMatchObject({
      requiresCompletionProof: true,
      completionProofType: 'MULTI',
      completionProofTypes: ['PHOTO', 'COMMENT'],
      completionProofMode: 'ALL_SELECTED',
      completionProofPrompt: 'Show the meter',
      requiresApproval: true,
    });
    expect(p.submitForApprovalOnCreate).toBeUndefined();
  });

  it('drops reminders when there is no due date and uses day of month for monthly', () => {
    expect(advancedPayload(with_({reminderOffsets: [15]}), {dueDate: null, timezone: null}).reminders).toBeUndefined();
    const monthly = advancedPayload(with_({recurrence: {kind: 'MONTHLY', interval: 1, weekdays: [], count: null}}), {dueDate: '2026-12-31', timezone: null});
    expect(monthly.recurrenceRule).toMatchObject({recurrenceType: 'MONTHLY', dayOfMonth: 31, endMode: 'NEVER'});
  });
});

describe('Full Create: summary', () => {
  it('lists every requirement before submit', () => {
    const s = with_({
      recurrence: {kind: 'DAILY', interval: 1, weekdays: [], count: null},
      dependencies: [
        {taskId: 'a', title: 'A', direction: 'BLOCKED_BY'},
        {taskId: 'b', title: 'B', direction: 'BLOCKING'},
      ],
      location: {mode: 'COMPLETION', latitude: 1, longitude: 2, radiusMeters: 250, label: null},
      proof: {required: true, types: ['PHOTO'], mode: 'ANY_ONE', prompt: ''},
      approval: {required: true, submitOnCreate: true},
    });
    expect(requirementSummary(s, '2026-12-09')).toEqual([
      'Repeats: Every day',
      'Waits for 1 task',
      'Blocks 1 task',
      'On-site check to complete (within 250 m)',
      'Evidence: Photo',
      'Sent for approval when created',
    ]);
    expect(advancedCount(s)).toBe(4);
    expect(advancedCount(EMPTY_ADVANCED)).toBe(0);
  });
});
