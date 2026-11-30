import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnifiedTaskPayload,
  computeExpectedCreatedTaskCount,
  createTaskFromCalendarDate,
  createTaskFromClientContext,
  createTaskFromDepartmentContext,
  createTaskFromEmployeeContext,
  createTaskFromIdeaContext,
  createTaskFromProjectContext,
  createTaskFromTemplateContext,
  validateTaskCreationForm,
} from '../../src/lib/tasks/task-creation-adapters.ts';

function unwrapDepartmentsResponse(res: unknown): any[] {
  if (Array.isArray(res)) return res;
  if (res && typeof res === 'object' && Array.isArray((res as any).data)) {
    return (res as any).data;
  }
  return [];
}

describe('Unified Add Task Adapters, Validation & Payload Builder', () => {
  it('unwraps both array and { data, meta } department API envelopes', () => {
    const paginated = {
      data: [{ id: 'dept-1', name: 'Engineering' }],
      meta: { total: 1, page: 1, limit: 20 },
    };
    assert.deepEqual(unwrapDepartmentsResponse(paginated), [{ id: 'dept-1', name: 'Engineering' }]);
    assert.deepEqual(unwrapDepartmentsResponse([{ id: 'dept-2', name: 'Design' }]), [
      { id: 'dept-2', name: 'Design' },
    ]);
    assert.deepEqual(unwrapDepartmentsResponse(null), []);
  });

  it('rejects missing title, inverted date ranges, negative estimates, and invalid client selection', () => {
    assert.equal(validateTaskCreationForm({ title: '   ' }), 'Task title is required.');
    assert.equal(
      validateTaskCreationForm({
        title: 'Launch API',
        startDate: '2026-12-10',
        dueDate: '2026-12-05',
      }),
      'Due date cannot be earlier than start date.',
    );
    assert.equal(
      validateTaskCreationForm({ title: 'Launch API', estimatedMinutes: -15 }),
      'Estimated time cannot be negative.',
    );
    assert.equal(
      validateTaskCreationForm({
        title: 'Portal Deliverable',
        visibility: 'SELECTED_CLIENTS',
        visibleClientIds: [],
      }),
      'Select at least one client when visibility is set to Selected Clients.',
    );
    assert.equal(
      validateTaskCreationForm({
        title: 'Valid Task',
        startDate: '2026-12-01',
        dueDate: '2026-12-05',
        estimatedMinutes: 90,
      }),
      null,
    );
  });

  it('computes expected created task count for COLLABORATIVE vs INDIVIDUAL modes', () => {
    assert.equal(computeExpectedCreatedTaskCount('COLLABORATIVE', 4), 1);
    assert.equal(computeExpectedCreatedTaskCount('INDIVIDUAL', 1), 1);
    assert.equal(computeExpectedCreatedTaskCount('INDIVIDUAL', 3), 3);
  });

  it('builds complete unified task payloads preserving project/dept/proof/reminder/idempotency fields', () => {
    const payload = buildUnifiedTaskPayload({
      title: '  Verify Production Release  ',
      description: 'Run smoke tests',
      priority: 'HIGH',
      taskType: 'TASK',
      projectId: 'proj_123',
      taskGroupId: 'grp_1',
      milestoneId: 'ms_1',
      departmentIds: ['dept_eng', 'dept_qa'],
      assignToDepartmentMembers: true,
      assigneeIds: ['user_1', 'user_2'],
      assignmentMode: 'INDIVIDUAL',
      primaryAssigneeId: 'user_1',
      watcherIds: ['user_3'],
      dueDate: '2026-12-15',
      dueTime: '18:30',
      dueTimezone: 'Asia/Kolkata',
      estimatedMinutes: '120',
      untilDone: true,
      remindersDisabled: false,
      reminderIntervals: [0, 60],
      reminderChannels: ['WHATSAPP', 'IN_APP'],
      useSmartReminderDefaults: false,
      checklists: [
        {
          title: 'Release Checks',
          items: [{ title: 'Run tests', approvalRequired: true, proofRequired: true, proofType: 'COMMENT' }],
        },
      ],
      subtasks: [{ title: 'Verify logs', priority: 'MEDIUM', assigneeId: 'user_2' }],
      dependencies: [{ taskId: 'task_prev', direction: 'BLOCKED_BY' }],
      recurrenceEnabled: true,
      recurrenceType: 'WEEKLY',
      recurrenceFrequency: 1,
      recurrenceBehavior: 'SCHEDULE_BASED',
      recurrenceEndMode: 'COUNT',
      recurrenceMaxOccurrences: 4,
      customFieldValues: { cf_1: 'v1', cf_empty: '' },
      labelIds: ['lbl_1'],
      inlineTags: [{ name: 'release', color: '#4f46e5' }],
      attachments: [{ originalFileName: 'plan.pdf', mimeType: 'application/pdf', sizeBytes: 2048 }],
      visibility: 'SELECTED_CLIENTS',
      visibleClientIds: ['client_1'],
      requiresClientApproval: true,
      requestedByClientId: 'client_1',
      requiresApproval: true,
      approvalWorkflowId: 'wf_1',
      submitForApprovalOnCreate: true,
      requiresCompletionProof: true,
      completionProofType: 'PHOTO',
      completionProofPrompt: 'Attach screenshot of green suite',
      confirmOverload: true,
      idempotencyKey: 'idem_abc_123',
      draftId: 'draft_1',
      contextKey: 'project:proj_123',
      sourceModule: 'PROJECT',
      sourceRecordId: 'proj_123',
    });

    assert.equal(payload.title, 'Verify Production Release');
    assert.equal(payload.dueDate, '2026-12-15T18:30:00');
    assert.equal(payload.hasExplicitTime, true);
    assert.equal(payload.applyDefaultDueTime, false);
    assert.equal(payload.departmentId, 'dept_eng');
    assert.deepEqual(payload.departmentIds, ['dept_eng', 'dept_qa']);
    assert.equal(payload.assignToDepartmentMembers, true);
    assert.equal(payload.assignmentMode, 'INDIVIDUAL');
    assert.equal(payload.requiresCompletionProof, true);
    assert.equal(payload.completionProofType, 'PHOTO');
    assert.equal(payload.idempotencyKey, 'idem_abc_123');
    assert.equal(payload.customFieldValues?.length, 1);
    assert.equal(payload.reminders?.length, 2);
    assert.deepEqual(payload.reminders?.[0].channels, ['WHATSAPP', 'IN_APP']);
    assert.equal(payload.recurrenceRule?.maxOccurrences, 4);
  });

  it('produces clean pre-populated context objects across modules including future Ideas adapter', () => {
    assert.deepEqual(createTaskFromProjectContext('p1', { taskGroupId: 'g1', milestoneId: 'm1' }), {
      defaultProjectId: 'p1',
      defaultTaskGroupId: 'g1',
      defaultMilestoneId: 'm1',
      defaultTaskListId: null,
      defaultDueDate: null,
      sourceModule: 'PROJECT',
      sourceRecordId: 'p1',
    });
    assert.equal(createTaskFromDepartmentContext('d1').defaultDepartmentId, 'd1');
    assert.equal(createTaskFromEmployeeContext('u1').defaultEmployeeId, 'u1');
    assert.equal(createTaskFromClientContext('c1').defaultClientId, 'c1');
    assert.equal(createTaskFromTemplateContext('tpl1', 'p2').defaultTemplateId, 'tpl1');
    assert.equal(createTaskFromCalendarDate('2026-12-01').defaultDueDate, '2026-12-01');
    const ideaCtx = createTaskFromIdeaContext({
      id: 'idea_42',
      title: 'Build dark theme preset',
      tags: ['ui'],
      suggestedProjectId: 'proj_ui',
      suggestedAssigneeIds: ['user_ui'],
    });
    assert.equal(ideaCtx.sourceModule, 'IDEA');
    assert.equal(ideaCtx.sourceRecordId, 'idea_42');
    assert.equal(ideaCtx.defaultProjectId, 'proj_ui');
    assert.equal(ideaCtx.ideaDraft?.title, 'Build dark theme preset');
  });
});
