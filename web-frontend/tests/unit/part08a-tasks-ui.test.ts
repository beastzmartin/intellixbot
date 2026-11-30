import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTaskUpdatePayload,
  buildUnifiedTaskPayload,
} from '../../src/lib/tasks/task-creation-adapters.ts';

describe('Part 08A Frontend Task Edit Adapters, Checklists & View Payloads', () => {
  it('preserves checklist item IDs, instructions, multi proofTypes, and explicit null dueDate in buildTaskUpdatePayload', () => {
    const payload = buildTaskUpdatePayload({
      title: 'Updated Safety Inspection',
      description: 'Inspect floor 3 panels',
      priority: 'HIGH',
      taskType: 'TASK',
      statusId: 'st_in_progress',
      projectId: 'proj_1',
      taskListId: 'tl_1',
      taskGroupId: '',
      milestoneId: '',
      departmentIds: ['dept_1', 'dept_2'],
      assigneeIds: ['u_1', 'u_2'],
      assignmentMode: 'COLLABORATIVE',
      primaryAssigneeId: 'u_1',
      watcherIds: ['u_3'],
      ownerId: 'u_1',
      startDate: '2026-12-01',
      dueDate: '',
      dueTime: '',
      dueTimezone: 'Asia/Kolkata',
      estimatedMinutes: '90',
      untilDone: true,
      instructions: 'Wear insulated gloves and capture serial numbers.',
      links: [{ label: 'SOP Manual', url: 'https://example.com/sop' }],
      requiresLocationVerification: true,
      locationVerificationConfig: { radiusMeters: 150, siteName: 'Plant A' },
      remindersDisabled: false,
      reminderIntervals: [30, 1440],
      reminderChannels: ['IN_APP', 'WHATSAPP'],
      checklists: [
        {
          id: 'cl_existing_1',
          title: 'Electrical Checks',
          items: [
            {
              id: 'cli_existing_1',
              title: 'Verify breaker label',
              instructions: 'Check panel door index',
              isRequired: true,
              assignedUserId: 'u_2',
              dueDate: '2026-12-02',
              sortOrder: 10,
              approvalRequired: true,
              proofRequired: true,
              proofType: 'PHOTO',
              proofTypes: ['PHOTO', 'TEXT'],
              proofPrompt: 'Upload breaker plate photo',
            },
            {
              title: 'New checklist item',
              isRequired: false,
              sortOrder: 20,
            },
          ],
        },
      ],
      subtasks: [{ id: 'sub_1', title: 'Lockout tagout', priority: 'URGENT', assigneeId: 'u_1' }],
      dependencies: [{ taskId: 'task_prev', direction: 'BLOCKED_BY' }],
      recurrenceEnabled: true,
      recurrenceType: 'WEEKLY',
      recurrenceFrequency: 2,
      recurrenceBehavior: 'SCHEDULE_BASED',
      recurrenceEndMode: 'COUNT',
      recurrenceMaxOccurrences: 10,
      editScope: 'THIS_AND_FOLLOWING',
      customFieldValues: { cf_site: 'Plant-01', cf_empty: '' },
      labelIds: ['lbl_safety'],
      inlineTags: [{ name: 'audit', color: '#f59e0b' }],
      attachments: [],
      visibility: 'CLIENT_VISIBLE',
      visibleClientIds: [],
      requiresClientApproval: true,
      requiresApproval: true,
      approvalWorkflowId: 'wf_1',
      requiresCompletionProof: true,
      completionProofType: 'PHOTO',
      completionProofPrompt: 'Submit signed checklist sheet',
      expectedVersion: 4,
    });

    assert.equal(payload.title, 'Updated Safety Inspection');
    assert.equal(payload.dueDate, null, 'Empty dueDate in edit mode must serialize explicit null to clear');
    assert.deepEqual(payload.departmentIds, ['dept_1', 'dept_2']);
    assert.equal(payload.departmentId, 'dept_1');
    assert.deepEqual(payload.watcherIds, ['u_3']);
    assert.deepEqual(payload.labelIds, ['lbl_safety']);
    assert.equal(payload.instructions, 'Wear insulated gloves and capture serial numbers.');
    assert.deepEqual(payload.links, [{ label: 'SOP Manual', url: 'https://example.com/sop' }]);
    assert.equal(payload.requiresLocationVerification, true);
    assert.deepEqual(payload.locationVerificationConfig, { radiusMeters: 150, siteName: 'Plant A' });
    assert.equal(payload.expectedVersion, 4);
    assert.equal(payload.editScope, 'THIS_AND_FOLLOWING');
    assert.deepEqual(payload.customFieldValues, [
      { customFieldId: 'cf_site', value: 'Plant-01' },
      { customFieldId: 'cf_empty', value: '' },
    ]);

    assert.equal(payload.checklists.length, 1);
    assert.equal(payload.checklists[0].id, 'cl_existing_1');
    assert.equal(payload.checklists[0].items[0].id, 'cli_existing_1');
    assert.equal(payload.checklists[0].items[0].instructions, 'Check panel door index');
    assert.deepEqual(payload.checklists[0].items[0].proofTypes, ['PHOTO', 'TEXT']);
    assert.equal(payload.checklists[0].items[1].id, undefined);
    assert.equal(payload.subtasks[0].id, 'sub_1');
    assert.equal(payload.recurrenceRule.recurrenceType, 'WEEKLY');
    assert.equal(payload.recurrenceRule.frequency, 2);
    assert.equal(payload.recurrenceRule.maxOccurrences, 10);
  });

  it('builds create payload with checklists multi proofTypes and disables reminders when requested', () => {
    const payload = buildUnifiedTaskPayload({
      title: 'Create SOP Task',
      description: '',
      priority: 'MEDIUM',
      taskType: 'TASK',
      departmentIds: [],
      assignToDepartmentMembers: false,
      assigneeIds: ['u_1'],
      assignmentMode: 'COLLABORATIVE',
      watcherIds: ['u_2'],
      dueDate: '2026-12-05',
      dueTime: '17:30',
      untilDone: false,
      instructions: 'Read step 1',
      links: [{ label: 'Docs', url: 'https://docs.example.com' }],
      requiresLocationVerification: false,
      remindersDisabled: true,
      reminderIntervals: [15],
      reminderChannels: ['IN_APP'],
      checklists: [
        {
          title: 'Pre-flight',
          items: [
            {
              title: 'Upload log',
              proofRequired: true,
              proofTypes: ['FILE', 'VOICE_NOTE'],
            },
          ],
        },
      ],
      subtasks: [],
      dependencies: [],
      recurrenceEnabled: false,
      customFieldValues: {},
      labelIds: [],
      inlineTags: [],
      attachments: [],
      visibility: 'INTERNAL_ONLY',
      visibleClientIds: [],
      requiresClientApproval: false,
      requiresApproval: false,
      requiresCompletionProof: false,
      confirmOverload: false,
    });

    assert.equal(payload.dueDate, '2026-12-05T17:30:00');
    assert.equal(payload.remindersDisabled, true);
    assert.equal(payload.reminders, undefined);
    assert.deepEqual(payload.watcherIds, ['u_2']);
    assert.equal(payload.instructions, 'Read step 1');
    assert.deepEqual(payload.checklists?.[0].items[0].proofTypes, ['FILE', 'VOICE_NOTE']);
  });
});
