import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTaskUpdatePayload,
  buildUnifiedTaskPayload,
  validateTaskCreationForm,
} from '../../src/lib/tasks/task-creation-adapters.ts';
import {
  addDaysToYmd,
  extractDateAndTimeInTimezone,
  formatRecurrenceSummary,
  getSchedulingPresetDates,
  parseWeekdayIndices,
  WEEKDAY_CODES,
} from '../../src/lib/tasks/scheduling-helpers.ts';

describe('Part 08B Frontend Scheduling, Recurrence, Reminders, Proof & Dependencies Helpers', () => {
  it('validates same-day startTime <= dueTime and allows valid schedule ranges', () => {
    const invalidSameDay = validateTaskCreationForm({
      title: 'Site Inspection',
      startDate: '2026-12-10',
      startTime: '15:30',
      dueDate: '2026-12-10',
      dueTime: '10:00',
      isAllDay: false,
    });
    assert.ok(invalidSameDay);
    assert.match(invalidSameDay!, /cannot be earlier than start/i);

    const validAllDay = validateTaskCreationForm({
      title: 'Site Inspection',
      startDate: '2026-12-10',
      startTime: '15:30',
      dueDate: '2026-12-10',
      dueTime: '10:00',
      isAllDay: true,
    });
    assert.equal(validAllDay, null);
  });

  it('builds complete Part 08B unified create & edit payloads (recurrence, specific reminders, multi-proof, RELATED_TO)', () => {
    const createPayload = buildUnifiedTaskPayload({
      title: 'Monthly Transformer Maintenance',
      priority: 'HIGH',
      taskType: 'TASK',
      startDate: '2026-12-01',
      startTime: '08:30',
      dueDate: '2026-12-01',
      dueTime: '17:00',
      isAllDay: false,
      dueTimezone: 'Asia/Kolkata',
      untilDone: true,
      requiresLocationVerification: true,
      locationVerificationConfig: {
        latitude: 19.076,
        longitude: 72.8777,
        radiusMeters: 150,
        maxAccuracyMeters: 200,
        locationLabel: 'Mumbai Depot',
      },
      remindersDisabled: false,
      reminderIntervals: [30, 180],
      specificReminderTimes: ['2026-12-01T07:00:00.000Z'],
      reminderChannels: ['WHATSAPP', 'IN_APP'],
      recurrenceEnabled: true,
      recurrenceType: 'WEEKLY',
      recurrenceFrequency: 2,
      recurrenceDaysOfWeek: ['MON', 'WED', 'FRI'],
      recurrenceBehavior: 'COMPLETION_BASED',
      recurrenceEndMode: 'COUNT',
      recurrenceMaxOccurrences: 12,
      recurrenceStartsAt: '2026-12-01',
      recurrenceSkipMissed: true,
      requiresCompletionProof: true,
      completionProofMode: 'ALL_SELECTED',
      completionProofTypes: ['PHOTO', 'VOICE_NOTE', 'COMMENT'],
      completionProofMinAttachments: 2,
      dependencies: [
        { taskId: 'task_prereq', direction: 'BLOCKED_BY', lagHours: 4 },
        { taskId: 'task_ref', direction: 'RELATED_TO', lagHours: 0 },
      ],
    });

    assert.equal(createPayload.untilDone, true);
    assert.equal(createPayload.isAllDay, false);
    assert.equal(createPayload.completionProofMode, 'ALL_SELECTED');
    assert.deepEqual(createPayload.completionProofTypes, ['PHOTO', 'VOICE_NOTE', 'COMMENT']);
    assert.equal(createPayload.completionProofMinAttachments, 2);
    assert.equal(createPayload.recurrenceRule?.daysOfWeek, 'MON,WED,FRI');
    assert.equal(createPayload.recurrenceRule?.behavior, 'COMPLETION_BASED');
    assert.equal(createPayload.recurrenceRule?.skipMissedOccurrences, true);
    assert.ok(
      createPayload.reminders?.some((r) => r.reminderType === 'SPECIFIC_TIME'),
      'Expected SPECIFIC_TIME reminder entry',
    );
    assert.equal(createPayload.dependencies?.length, 2);
    assert.equal(createPayload.dependencies?.[0].lagHours, 4);
    assert.equal(createPayload.dependencies?.[1].direction, 'RELATED_TO');

    const editPayload = buildTaskUpdatePayload({
      title: 'Monthly Transformer Maintenance v2',
      priority: 'URGENT',
      taskType: 'TASK',
      dueDate: '2026-12-02',
      dueTime: '18:00',
      recurrenceEnabled: true,
      recurrenceType: 'MONTHLY',
      recurrenceFrequency: 1,
      recurrenceDayOfMonth: 31,
      recurrenceMonthDayPolicy: 'LAST_DAY',
      editScope: 'THIS_AND_FOLLOWING',
      requiresCompletionProof: true,
      completionProofMode: 'ANY_ONE',
      completionProofTypes: ['FILE'],
      completionProofMinAttachments: 1,
    });
    assert.equal(editPayload.recurrenceRule?.dayOfMonth, 31);
    assert.equal(editPayload.recurrenceRule?.monthDayPolicy, 'LAST_DAY');
    assert.equal(editPayload.editScope, 'THIS_AND_FOLLOWING');
    assert.equal(editPayload.completionProofMinAttachments, 1);
  });

  it('normalizes weekday indices, timezone date/time extraction, preset dates, and recurrence summaries', () => {
    assert.deepEqual(parseWeekdayIndices('MON,WED'), [1, 3]);
    assert.deepEqual(parseWeekdayIndices([0, 5]), [0, 5]);
    assert.equal(WEEKDAY_CODES[1], 'MON');

    const extracted = extractDateAndTimeInTimezone('2026-12-10T11:30:00.000Z', 'Asia/Kolkata', false);
    assert.equal(extracted.date, '2026-12-10');
    assert.equal(extracted.time, '17:00');

    assert.equal(addDaysToYmd('2026-12-30', 3), '2027-01-02');
    const presets = getSchedulingPresetDates('Asia/Kolkata');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(presets.today));
    assert.equal(presets.tomorrow, addDaysToYmd(presets.today, 1));

    const summary = formatRecurrenceSummary({
      recurrenceType: 'WEEKLY',
      frequency: 2,
      daysOfWeek: 'MON,THU',
      behavior: 'COMPLETION_BASED',
      endMode: 'COUNT',
      maxOccurrences: 6,
      skipMissedOccurrences: true,
    });
    assert.match(summary, /Every 2 weeks on Mon, Thu/i);
    assert.match(summary, /After completion/i);
    assert.match(summary, /Ends after 6 runs/i);
    assert.match(summary, /Skip missed runs/i);
  });
});
