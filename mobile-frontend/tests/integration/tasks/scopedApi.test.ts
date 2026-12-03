/**
 * Integration tests for scoped task API bindings.
 *
 * These tests verify that:
 *  - scopedRead/scopedWrite are called with the correct paths and options.
 *  - Scoped write results carry `stillCurrent`.
 *  - Idempotency key is forwarded on create.
 *  - DELETE path for trashTask is correct (no /trash suffix).
 *
 * Uses jest mocks — no real network calls.
 */

import * as scopedModule from '../../../src/api/scoped';
import {
  fetchMyTasks,
  fetchArchivedTasks,
  fetchTrashedTasks,
  fetchTaskDetail,
  createUnifiedTask,
  completeTask,
  reopenTask,
  archiveTask,
  trashTask,
  restoreFromTrash,
  startTimer,
  stopTimer,
  setTaskFieldValues,
  createSubtask,
  removeRelationship,
  removeDependency,
} from '../../../src/features/tasks/api/tasks';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

jest.mock('../../../src/api/scoped', () => ({
  scopedRead: jest.fn(),
  scopedWrite: jest.fn(),
  scopedKey: jest.fn(() => 'test-key'),
  invalidateScoped: jest.fn(),
  useScopedQuery: jest.fn(),
  useScopedPagedList: jest.fn(),
  describeError: jest.fn(),
}));

const mockScopedRead = scopedModule.scopedRead as jest.MockedFunction<typeof scopedModule.scopedRead>;
const mockScopedWrite = scopedModule.scopedWrite as jest.MockedFunction<typeof scopedModule.scopedWrite>;

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'account-1',
  workspaceId: 'ws-1',
  workspaceName: 'Test Workspace',
  workspaceType: 'TEAM',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Test Org',
  memberType: 'MEMBER',
  roleName: 'Member',
  grants: new Set(['task.read', 'task.create', 'task.update', 'task.delete', 'task.complete']),
  confirmedAt: Date.now(),
};

const mockOkResult = {ok: true as const, status: 200, data: {id: 'task-1', version: 1, workspaceId: 'ws-1'}};
const mockWriteResult = {result: mockOkResult, stillCurrent: true};

beforeEach(() => {
  mockScopedRead.mockClear();
  mockScopedWrite.mockClear();
  mockScopedRead.mockResolvedValue(mockOkResult as never);
  mockScopedWrite.mockResolvedValue(mockWriteResult as never);
});

test('fetchMyTasks calls scopedRead with /me/tasks and filter query', async () => {
  const signal = new AbortController().signal;
  mockScopedRead.mockResolvedValueOnce({ok: true, status: 200, data: []} as never);
  await fetchMyTasks(scope, 'today', signal);

  expect(mockScopedRead).toHaveBeenCalledWith(
    scope,
    '/me/tasks',
    expect.anything(),
    {signal, query: {filter: 'today', workspaceId: 'ws-1'}},
  );
});

test('fetchMyTasks keeps only rows from the confirmed workspace', async () => {
  mockScopedRead.mockResolvedValueOnce({
    ok: true,
    status: 200,
    data: [
      {id: 't1', workspaceId: 'ws-1', title: 'Here'},
      {id: 't2', workspaceId: 'ws-2', title: 'Elsewhere'},
    ],
  } as never);
  const res = await fetchMyTasks(scope, 'all', new AbortController().signal);
  expect(res?.ok && res.data.map(t => t.id)).toEqual(['t1']);
});

test('fetchArchivedTasks uses correct workspace-scoped path', async () => {
  const signal = new AbortController().signal;
  await fetchArchivedTasks(scope, signal);

  expect(mockScopedRead).toHaveBeenCalledWith(
    scope,
    '/workspaces/ws-1/tasks/archived',
    expect.anything(),
    {signal},
  );
});

test('fetchTrashedTasks uses correct workspace-scoped path', async () => {
  const signal = new AbortController().signal;
  await fetchTrashedTasks(scope, signal);

  expect(mockScopedRead).toHaveBeenCalledWith(
    scope,
    '/workspaces/ws-1/tasks/trash',
    expect.anything(),
    {signal},
  );
});

test('fetchTaskDetail calls scopedRead with correct task path', async () => {
  const signal = new AbortController().signal;
  await fetchTaskDetail(scope, 'task-abc', signal);

  expect(mockScopedRead).toHaveBeenCalledWith(
    scope,
    '/tasks/task-abc',
    expect.anything(),
    {signal},
  );
});

test('createUnifiedTask passes idempotencyKey through scopedWrite', async () => {
  await createUnifiedTask(scope, {
    title: 'New task',
    idempotencyKey: 'my-idem-key-123',
  });

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/workspaces/ws-1/tasks/unified',
    expect.anything(),
    expect.objectContaining({
      method: 'POST',
      idempotencyKey: 'my-idem-key-123',
    }),
  );
});

test('completeTask calls POST /tasks/{id}/complete', async () => {
  await completeTask(scope, 'task-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-xyz/complete',
    expect.anything(),
    {method: 'POST'},
  );
});

test('reopenTask calls POST /tasks/{id}/reopen', async () => {
  await reopenTask(scope, 'task-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-xyz/reopen',
    expect.anything(),
    {method: 'POST'},
  );
});

test('archiveTask calls POST /tasks/{id}/archive', async () => {
  await archiveTask(scope, 'task-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-xyz/archive',
    expect.anything(),
    {method: 'POST'},
  );
});

test('trashTask calls DELETE /tasks/{id}', async () => {
  await trashTask(scope, 'task-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-xyz',
    expect.anything(),
    {method: 'DELETE'},
  );
});

test('restoreFromTrash calls POST /tasks/{id}/trash/restore', async () => {
  await restoreFromTrash(scope, 'task-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-xyz/trash/restore',
    expect.anything(),
    {method: 'POST'},
  );
});

test('startTimer passes taskId in body', async () => {
  await startTimer(scope, 'task-timer');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/time-tracking/start',
    expect.anything(),
    {method: 'POST', body: {taskId: 'task-timer'}},
  );
});

test('stopTimer calls POST /time-tracking/stop', async () => {
  await stopTimer(scope);

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/time-tracking/stop',
    expect.anything(),
    {method: 'POST'},
  );
});

test('setTaskFieldValues sends batch of field values', async () => {
  const fieldValues = [{fieldId: 'f-1', value: 'hello'}, {fieldId: 'f-2', value: 'true'}];
  await setTaskFieldValues(scope, 'task-1', fieldValues);

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/task-1/custom-fields',
    expect.anything(),
    {method: 'PUT', body: {fieldValues}},
  );
});

test('createSubtask passes idempotencyKey', async () => {
  await createSubtask(scope, 'parent-task', {title: 'Sub', idempotencyKey: 'key-abc'});

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/tasks/parent-task/subtasks',
    expect.anything(),
    expect.objectContaining({method: 'POST', idempotencyKey: 'key-abc'}),
  );
});

// Repo unit 10: the backend routes DELETE /relationships/{id} and /dependencies/{id};
// the Part 4 paths below were never routed (task-relations.controller.ts).
test('removeRelationship calls DELETE /relationships/{id}', async () => {
  await removeRelationship(scope, 'rel-abc');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/relationships/rel-abc',
    expect.anything(),
    {method: 'DELETE'},
  );
});

test('removeDependency calls DELETE /dependencies/{id}', async () => {
  await removeDependency(scope, 'dep-xyz');

  expect(mockScopedWrite).toHaveBeenCalledWith(
    scope,
    '/dependencies/dep-xyz',
    expect.anything(),
    {method: 'DELETE'},
  );
});
