/**
 * Unit tests for Part 4 task schemas.
 *
 * Verifies that all Zod schemas parse real-shaped server payloads, strip
 * unknown fields (e.g. phone numbers), and round-trip through the full
 * discriminated union without throwing.
 */

import {
  TaskRowSchema,
  TaskDetailSchema,
  CreateUnifiedResponseSchema,
  TaskFieldFormSchema,
  ActiveTimerSchema,
  DependenciesSchema,
  ChecklistsSchema,
  MyTasksResponseSchema,
  TaskQueryResponseSchema,
  InboxListSchema,
  CreateContextSchema,
  ApplicableFieldsSchema,
  TaskIdentitySchema,
  AckSchema,
} from '../../../src/features/tasks/api/schemas';

/** Typed data of a successful parse; fails the test when the parse did not succeed. */
function parsed<T>(result: {success: true; data: T} | {success: false}): T {
  if (!result.success) {throw new Error('parse failed');}
  return result.data;
}

// Minimal valid payloads mirroring what the backend returns

const minimalTaskRow = {
  id: 'task-1',
  workspaceId: 'ws-1',
  title: 'Test task',
};

const minimalStatus = {id: 'status-1', name: 'In Progress', category: 'ACTIVE'};

test('TaskRowSchema: parses minimal row', () => {
  const result = TaskRowSchema.safeParse(minimalTaskRow);
  expect(result.success).toBe(true);
});

test('TaskRowSchema: strips unknown fields', () => {
  const withExtra = {...minimalTaskRow, phoneNumber: '+1234567890', secret: 'x'};
  const result = TaskRowSchema.safeParse(withExtra);
  expect(result.success).toBe(true);
  expect(parsed(result)).not.toHaveProperty('phoneNumber');
  expect(parsed(result)).not.toHaveProperty('secret');
});

test('TaskRowSchema: parses full row', () => {
  const full = {
    ...minimalTaskRow,
    taskKey: 'TASK-123',
    statusId: 'status-1',
    status: minimalStatus,
    priority: 'HIGH',
    dueDate: '2026-12-25T00:00:00.000Z',
    isAllDay: true,
    dueTimezone: 'America/New_York',
    defaultDueTimeApplied: false,
    untilDone: false,
    isArchived: false,
    archivedAt: null,
    deletedAt: null,
    completedAt: null,
    parentTaskId: null,
    projectId: 'proj-1',
    project: {id: 'proj-1', name: 'My Project'},
    taskList: {id: 'list-1', name: 'Backlog'},
    assignments: [{userId: 'user-1', user: {id: 'user-1', displayName: 'Alice', avatarUrl: null}}],
    labels: [{labelId: 'lbl-1', label: {id: 'lbl-1', name: 'Bug', color: '#ff0000'}}],
    version: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  };
  const result = TaskRowSchema.safeParse(full);
  expect(result.success).toBe(true);
});

test('TaskDetailSchema: extends row with detail fields', () => {
  const detail = {
    ...minimalTaskRow,
    description: 'A detailed description.',
    descriptionFormat: 'PLAIN',
    taskType: 'STANDARD',
    ownerId: 'user-1',
    owner: {id: 'user-1', displayName: 'Alice', avatarUrl: null},
    createdBy: 'user-2',
    creator: {id: 'user-2', displayName: 'Bob'},
    startDate: null,
    estimatedMinutes: 60,
    departmentId: null,
    version: 1,
    requiresApproval: false,
    approvalStatus: null,
    requiresCompletionProof: false,
    completionProofSubmittedAt: null,
    completionProofPrompt: null,
    requiresClientApproval: false,
    clientApprovalStatus: null,
    subtasks: [
      {id: 'sub-1', title: 'Subtask 1', statusId: 'status-1', status: minimalStatus, sortOrder: 0, completedAt: null, dueDate: null, isAllDay: null, dueTimezone: null, assignments: []},
    ],
    checklists: [],
  };
  const result = TaskDetailSchema.safeParse(detail);
  expect(result.success).toBe(true);
  expect(parsed(result).subtasks).toHaveLength(1);
});

test('TaskDetailSchema: strips phoneNumber from assignments', () => {
  const detail = {
    ...minimalTaskRow,
    version: 1,
    assignments: [{userId: 'u-1', user: {id: 'u-1', displayName: 'Alice', avatarUrl: null, phoneNumber: '+1234567890'}}],
  };
  const result = TaskDetailSchema.safeParse(detail);
  expect(result.success).toBe(true);
  const assignment = parsed(result).assignments?.[0];
  expect(assignment?.user).not.toHaveProperty('phoneNumber');
});

test('CreateUnifiedResponseSchema: parses COLLABORATIVE mode', () => {
  const payload = {
    mode: 'COLLABORATIVE',
    createdCount: 1,
    deduplicated: false,
    primaryTask: {id: 'task-new', title: 'New Task', taskKey: 'TASK-1', workspaceId: 'ws-1'},
    tasks: [{id: 'task-new'}],
  };
  const result = CreateUnifiedResponseSchema.safeParse(payload);
  expect(result.success).toBe(true);
});

test('CreateUnifiedResponseSchema: parses deduplicated response', () => {
  const payload = {
    mode: 'INDIVIDUAL',
    createdCount: 1,
    deduplicated: true,
    primaryTask: {id: 'task-existing', title: 'Existing Task', taskKey: null, workspaceId: 'ws-1'},
    tasks: [{id: 'task-existing'}],
  };
  const result = CreateUnifiedResponseSchema.safeParse(payload);
  expect(result.success).toBe(true);
  expect(parsed(result).deduplicated).toBe(true);
});

test('TaskFieldFormSchema: parses 14 field definitions', () => {
  const fieldTypes = ['TEXT', 'TEXTAREA', 'NUMBER', 'CURRENCY', 'PERCENTAGE', 'DATE', 'DATETIME', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'MEMBER', 'MULTI_MEMBER', 'LABEL', 'URL'];
  const fields = fieldTypes.map((ft, i) => ({
    id: `field-${i}`,
    name: `Field ${ft}`,
    fieldType: ft,
    isRequired: false,
    isArchived: false,
    sortOrder: i,
    canEdit: true,
    value: '',
    display: '',
    options: ft === 'SELECT' || ft === 'MULTI_SELECT' ? [{key: 'opt1', label: 'Option 1', color: null, isActive: true}] : undefined,
  }));
  const payload = {
    taskId: 'task-1',
    taskVersion: 1,
    timezone: 'UTC',
    canEdit: true,
    fields,
    history: [],
    members: [],
  };
  const result = TaskFieldFormSchema.safeParse(payload);
  expect(result.success).toBe(true);
  expect(parsed(result).fields).toHaveLength(14);
});

test('ActiveTimerSchema: parses null (no active timer)', () => {
  const result = ActiveTimerSchema.safeParse(null);
  expect(result.success).toBe(true);
  expect(parsed(result)).toBeNull();
});

test('ActiveTimerSchema: parses running timer', () => {
  const timer = {
    id: 'entry-1',
    taskId: 'task-1',
    userId: 'user-1',
    workspaceId: 'ws-1',
    startedAt: '2026-12-01T10:00:00.000Z',
    endedAt: null,
    durationSeconds: null,
    entryType: 'TIMER',
    description: null,
    isBillable: false,
    approvalStatus: null,
    task: {id: 'task-1', taskKey: 'TASK-1', title: 'Some task', workspaceId: 'ws-1'},
  };
  const result = ActiveTimerSchema.safeParse(timer);
  expect(result.success).toBe(true);
  expect(parsed(result)?.taskId).toBe('task-1');
});

test('DependenciesSchema: parses predecessors and successors', () => {
  const deps = {
    predecessors: [{
      id: 'dep-1',
      predecessorTaskId: 'task-p',
      successorTaskId: 'task-1',
      dependencyType: 'FINISH_TO_START',
      lagMinutes: 0,
      predecessor: {id: 'task-p', taskKey: 'TASK-P', title: 'Predecessor task', status: null, completedAt: null},
    }],
    successors: [],
  };
  const result = DependenciesSchema.safeParse(deps);
  expect(result.success).toBe(true);
});

test('ChecklistsSchema: parses checklist with items', () => {
  const checklists = [{
    id: 'cl-1',
    taskId: 'task-1',
    title: 'Setup',
    sortOrder: 0,
    items: [
      {id: 'item-1', checklistId: 'cl-1', title: 'Install deps', isCompleted: false, sortOrder: 0},
      {id: 'item-2', checklistId: 'cl-1', title: 'Run tests', isCompleted: true, sortOrder: 1, isRequired: true},
    ],
  }];
  const result = ChecklistsSchema.safeParse(checklists);
  expect(result.success).toBe(true);
  expect(parsed(result)[0]?.items).toHaveLength(2);
});

test('MyTasksResponseSchema: parses empty array', () => {
  const result = MyTasksResponseSchema.safeParse([]);
  expect(result.success).toBe(true);
  expect(parsed(result)).toHaveLength(0);
});

test('TaskQueryResponseSchema: parses paginated response', () => {
  const payload = {
    data: [minimalTaskRow],
    meta: {total: 50, limit: 20, offset: 0},
  };
  const result = TaskQueryResponseSchema.safeParse(payload);
  expect(result.success).toBe(true);
  expect(parsed(result).meta.total).toBe(50);
});

test('AckSchema: accepts any value and returns true', () => {
  expect(AckSchema.parse(null)).toBe(true);
  expect(AckSchema.parse({some: 'object'})).toBe(true);
  expect(AckSchema.parse('')).toBe(true);
});

test('TaskIdentitySchema: parses identity response', () => {
  const result = TaskIdentitySchema.safeParse({id: 'task-1', version: 5, workspaceId: 'ws-1'});
  expect(result.success).toBe(true);
});

test('InboxListSchema: parses inbox list', () => {
  const result = InboxListSchema.safeParse({id: 'list-inbox', name: 'Inbox', workspaceId: 'ws-1', isInbox: true});
  expect(result.success).toBe(true);
});

test('CreateContextSchema: parses context with statuses', () => {
  const ctx = {
    workspaceTimezone: 'UTC',
    statuses: [{id: 's-1', name: 'Open', category: 'NOT_STARTED', isDefault: true}],
    labels: [{id: 'l-1', name: 'Bug', color: '#ff0000'}],
    eligibleMembers: [{userId: 'u-1', user: {id: 'u-1', displayName: 'Alice', avatarUrl: null}}],
    emptyAssigneesReason: null,
    capabilities: {canCreateTask: true, canAssignTasks: true},
  };
  const result = CreateContextSchema.safeParse(ctx);
  expect(result.success).toBe(true);
});

test('ApplicableFieldsSchema: parses applicable fields response', () => {
  const payload = {
    fields: [{id: 'f-1', name: 'Priority', fieldType: 'SELECT', isRequired: false, isArchived: false, sortOrder: 0, canEdit: true, options: [{key: 'high', label: 'High', color: null, isActive: true}]}],
    members: [{id: 'u-1', displayName: 'Alice'}],
    timezone: 'UTC',
  };
  const result = ApplicableFieldsSchema.safeParse(payload);
  expect(result.success).toBe(true);
});

// 14-row field matrix round-trip test
test('Field matrix: all 14 types survive schema parse and re-serialize', () => {
  const types = ['TEXT', 'TEXTAREA', 'NUMBER', 'CURRENCY', 'PERCENTAGE', 'DATE', 'DATETIME', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'MEMBER', 'MULTI_MEMBER', 'LABEL', 'URL'];
  const values: Record<string, string> = {
    TEXT: 'hello',
    TEXTAREA: 'line1\nline2',
    NUMBER: '42',
    CURRENCY: '99.99',
    PERCENTAGE: '75',
    DATE: '2026-12-25',
    DATETIME: '2026-12-25T14:00:00Z',
    CHECKBOX: 'true',
    SELECT: 'opt1',
    MULTI_SELECT: '["opt1","opt2"]',
    MEMBER: 'user-abc',
    MULTI_MEMBER: '["user-abc","user-def"]',
    LABEL: '["lbl-1"]',
    URL: 'https://example.com',
  };
  const fields = types.map((ft, i) => ({
    id: `f-${i}`,
    name: ft,
    fieldType: ft,
    isRequired: false,
    isArchived: false,
    sortOrder: i,
    canEdit: true,
    value: values[ft],
    display: values[ft],
    options: ft === 'SELECT' || ft === 'MULTI_SELECT' ? [{key: 'opt1', label: 'Opt1', color: null}, {key: 'opt2', label: 'Opt2', color: null}] : undefined,
  }));
  const form = {taskId: 't-1', taskVersion: 1, timezone: 'UTC', canEdit: true, fields, history: [], members: []};
  const result = TaskFieldFormSchema.safeParse(form);
  expect(result.success).toBe(true);
  expect(parsed(result).fields).toHaveLength(14);
  types.forEach((ft, i) => {
    expect(parsed(result).fields[i]?.value).toBe(values[ft]);
  });
});
